"""Makes ../clearurls-mv3-VERSION.zip with manifest.json at the root, ready for chrome://extensions."""
import json
import pathlib
import zipfile

root = pathlib.Path(__file__).resolve().parent.parent
version = json.loads((root / "manifest.json").read_text(encoding="utf8"))["version"]
target = root.parent / f"clearurls-mv3-{version}.zip"
parts = ["manifest.json", "background.js", "clearurls.js", "browser-polyfill.js", "LICENSE", "README.md", "PRIVACY.md",
         "_locales", "core_js", "css", "external_js", "fonts", "html", "img", "rules"]

with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for part in parts:
        path = root / part
        for file in sorted(path.rglob("*")) if path.is_dir() else [path]:
            if file.is_file() and file.suffix != ".ts":
                archive.write(file, file.relative_to(root).as_posix())
print(target)
