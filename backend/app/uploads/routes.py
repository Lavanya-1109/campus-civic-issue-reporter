"""
Photo upload.

Storage backend is chosen by configuration:

- **Cloudinary** when CLOUDINARY_URL is set (production). The photo is
  uploaded to the `CLOUDINARY_FOLDER` folder with an *incoming*
  transformation that caps it at 1600px on the long side -- re-encoding the
  stored image, which also drops camera metadata (EXIF GPS location, device
  info) so a reporter's phone doesn't leak where they live. The URL handed
  back asks Cloudinary for f_auto/q_auto delivery, so browsers get a
  WEBP/AVIF/JPEG they can actually render (HEIC included).
- **Local disk** (UPLOAD_FOLDER) otherwise -- fine for local development,
  but files vanish on hosts with ephemeral disks (Render, Railway, ...), so
  app/config.py warns when this happens in production.

Either way the contract is the same: POST a file, get back {"url": ...}
to store as issues.photo_url and hand to <img src>.
"""

import uuid
from pathlib import Path

from flask import Blueprint, current_app, jsonify, request, send_from_directory

from app.auth.decorators import role_required
from app.errors import ApiError

bp = Blueprint("uploads", __name__, url_prefix="/api/uploads")

ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "heic"}


def _extension(filename: str) -> str:
    return filename.rsplit(".", 1)[-1].lower() if "." in filename else ""


def _detect_image_type(header: bytes):
    """Identifies the real image format from the file's magic bytes, so a
    renamed .exe/.html can't be stored as "photo.png". Returns the canonical
    extension, or None if it isn't one of the formats we accept. Pure
    byte checks -- no Pillow dependency."""
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if header.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "webp"
    if header[4:8] == b"ftyp" and header[8:12] in (b"heic", b"heix", b"hevc", b"heim", b"heis", b"mif1", b"msf1"):
        return "heic"
    return None


def cloudinary_enabled() -> bool:
    return bool(current_app.config.get("CLOUDINARY_URL"))


def _save_to_cloudinary(file, stored_id: str) -> str:
    # Imported lazily so local development doesn't need the package
    # configured. The SDK reads CLOUDINARY_URL from the environment itself.
    import cloudinary.uploader
    import cloudinary.utils
    from cloudinary.exceptions import Error as CloudinaryError

    try:
        result = cloudinary.uploader.upload(
            file.stream,
            public_id=stored_id,
            folder=current_app.config["CLOUDINARY_FOLDER"],
            resource_type="image",
            overwrite=False,
            # Incoming transformation: what gets *stored* is already
            # resized and re-encoded (metadata stripped).
            transformation=[{"width": 1600, "height": 1600, "crop": "limit"}],
        )
    except CloudinaryError as err:
        current_app.logger.warning("Cloudinary upload failed: %s", err)
        raise ApiError("photo upload failed, please try again", 502)

    url, _ = cloudinary.utils.cloudinary_url(
        result["public_id"],
        resource_type="image",
        type="upload",
        version=result.get("version"),
        secure=True,
        fetch_format="auto",
        quality="auto",
    )
    return url


def _save_to_disk(file, stored_id: str, ext: str) -> str:
    upload_folder = Path(current_app.config["UPLOAD_FOLDER"])
    upload_folder.mkdir(parents=True, exist_ok=True)
    stored_name = f"{stored_id}.{ext}"
    file.save(upload_folder / stored_name)
    return f"/api/uploads/{stored_name}"


@bp.post("")
@role_required("student", "faculty")
def upload_photo():
    if "photo" not in request.files:
        raise ApiError("multipart field 'photo' is required")

    file = request.files["photo"]
    if file.filename == "":
        raise ApiError("no file selected")

    ext = _extension(file.filename)
    if ext not in ALLOWED_EXTENSIONS:
        raise ApiError(
            f"unsupported file type '.{ext}' (allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))})"
        )

    # Trust the bytes, not the filename. The stored extension comes from the
    # detected type, which also keeps send_from_directory's Content-Type honest.
    header = file.stream.read(16)
    file.stream.seek(0)
    detected = _detect_image_type(header)
    if detected is None:
        raise ApiError("file is not a valid PNG, JPEG, WEBP or HEIC image")

    stored_id = str(uuid.uuid4())
    if cloudinary_enabled():
        url = _save_to_cloudinary(file, stored_id)
    else:
        url = _save_to_disk(file, stored_id, detected)
    return jsonify({"url": url}), 201


@bp.get("/<path:filename>")
def serve_upload(filename):
    # Local-disk storage only; with Cloudinary, photo_url points at
    # res.cloudinary.com directly and this route is never hit.
    upload_folder = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
    return send_from_directory(upload_folder, filename)
