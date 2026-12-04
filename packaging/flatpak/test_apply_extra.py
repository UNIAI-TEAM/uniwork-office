"""Offline fixture for the Flatpak extra-data installation: no runtimes, keys or downloads."""
import io
import os
import runpy
import tarfile
import tempfile
import unittest
from pathlib import Path


def deb(path, members, compression):
    payload = io.BytesIO()
    with tarfile.open(fileobj=payload, mode="w:" + compression) as archive:
        for name, body in members.items():
            header = tarfile.TarInfo(name)
            header.size = len(body)
            archive.addfile(header, io.BytesIO(body))
    with path.open("wb") as archive:
        archive.write(b"!<arch>\n")
        for name, body in [("debian-binary", b"2.0\n"), ("control.tar.gz", b"odd"), ("data.tar." + compression, payload.getvalue())]:
            header = f"{name + '/':<16}{0:<12}{0:<6}{0:<6}{100644:<8}{len(body):<10}" + chr(96) + "\n"
            archive.write(header.encode("ascii") + body + b"\n" * (len(body) % 2))


class ExtraData(unittest.TestCase):
    def test_failed_upgrade_preserves_working_install_and_retry_input(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            binary = root / "app/opt/GenOffice/genoffice"
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b"previous")
            src = root / "genoffice.deb"
            deb(src, {"share/help.txt": b"wrong app"}, "xz")
            before = src.read_bytes()
            main = runpy.run_path(str(Path(__file__).with_name("apply_extra")))["main"]
            main.__globals__.update(EXTRA=str(root), OUT=str(root/"app"), DEB=str(src))
            with self.assertRaises(SystemExit):
                main()
            self.assertEqual(binary.read_bytes(), b"previous")
            self.assertEqual(src.read_bytes(), before)
            self.assertEqual(sorted(os.listdir(root)), ["app", "genoffice.deb"])
            for kind in ("gz", "xz"):
                raw = b"new launcher " + kind.encode()
                deb(src, {"opt/GenOffice/genoffice": raw, "share/help.txt": b"help"}, kind)
                main()
                self.assertEqual(binary.read_bytes(), raw)
                self.assertEqual((root/"app/share/help.txt").read_bytes(), b"help")
                self.assertEqual(os.listdir(root), ["app"])


if __name__ == "__main__":
    unittest.main()
