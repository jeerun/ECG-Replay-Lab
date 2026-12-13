"""Build an offline VS Code debugger from an explicit list of reviewed files."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
FILES = {
    "package.json": "tools/pulse-debug/package.json",
    "README.md": "tools/pulse-debug/README.md",
    **{n: n for n in (
        "LICENSE", "tools/pulse-debug/extension.cjs", "tools/pulse-debug/adapter.mjs",
        "web/pulse-race.js", "web/pulse-debug.js", "native/pulse_race.c",
        "evidence/pulse-race-builds.json", "evidence/pulse-race-host.txt",
        "evidence/pulse-race-1.txt", "evidence/pulse-race-2.txt",
    )},
}


def manifest(metadata):
    return f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="{metadata['name']}" Version="{metadata['version']}" Publisher="{metadata['publisher']}"/>
    <DisplayName>{metadata['displayName']}</DisplayName>
    <Description xml:space="preserve">{metadata['description']}</Description>
    <Categories>Debuggers</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{metadata['engines']['vscode']}"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/>
    </Properties>
    <License>extension/LICENSE</License>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
  </Assets>
</PackageManifest>
""".encode()


def pulse_vsix(root=ROOT):
    files = {"extension/" + target: (root / src).read_bytes().replace(b"\r\n", b"\n")
             for target, src in FILES.items()}
    files["extension/web/package.json"] = b'{"type":"module"}\n'
    files["extension.vsixmanifest"] = manifest(json.loads(files["extension/package.json"]))
    types = dict(vsixmanifest="text/xml", json="application/json", md="text/markdown",
                 js="text/javascript", mjs="text/javascript", cjs="text/javascript",
                 txt="text/plain", c="text/plain")
    defaults = "".join(f'  <Default Extension="{ext}" ContentType="{mime}"/>\n'
                       for ext, mime in types.items())
    files["[Content_Types].xml"] = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
        + defaults + '  <Override PartName="/extension/LICENSE" ContentType="text/plain"/>\n</Types>\n'
    ).encode()
    output = BytesIO()
    # Keep the browser's pinned digest stable across Python/zlib builds.
    with ZipFile(output, "w") as z:
        for name, body in sorted(files.items()):
            item = ZipInfo(name, (2026, 12, 12, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            z.writestr(item, body, compress_type=ZIP_STORED)
    return output.getvalue()


def launch_json(root=ROOT):
    package = json.loads((root / FILES["package.json"]).read_bytes())
    cases = package["contributes"]["debuggers"][0]["initialConfigurations"]
    return (json.dumps({"version": "0.2.0", "configurations": cases}, indent=2) + "\n").encode()


if __name__ == "__main__":
    content = pulse_vsix()
    out = ROOT / "build/ECG-Pulse.vsix"
    out.parent.mkdir(exist_ok=True)
    out.write_bytes(content)
    print(out.name, len(content), "SHA-256", sha256(content).hexdigest())
