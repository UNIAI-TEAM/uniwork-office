# UniWork Office

[English](../../README.md) · Magyar

Dokumentumok, táblázatok, bemutatók és PDF-fájlok egy asztali alkalmazásban. A UniWork Office a [GenOffice](https://github.com/genspark-ai/genoffice) önálló márkanéven fejlesztett változata.

| Alkalmazás             | Formátumok és műveletek                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| UniWork Docs           | DOCX megnyitása, szerkesztése és mentése                                                        |
| UniWork Sheets         | XLSX-munkafüzetek; az alkalmazáshoz XLSM-, XLS- és CSV-fájlok is társíthatók                    |
| UniWork Slides         | PPTX-bemutatók                                                                                  |
| UniWork PDF            | PDF-fájlok megtekintése és szerkesztése; a közvetlen átírás a támogatott tartalmaknál érhető el |
| Markdown és HTML       | Markdown- és HTML-fájlok szerkesztése                                                           |
| UniWork Office Desktop | A szerkesztőket egy ablakban, külön lapokon nyitja meg                                          |

A helyi fájlok megnyitásához és mentéséhez nem kell fiók. A UniWork AI és a munkaterület dokumentumai UniWork-fiókkal érhetők el. A munkaterület dokumentumainál az alkalmazás ellenőrzi a hozzáférést és a verziót.

## Régebbi fájlok megnyitása

Word 97–2003-as dokumentumokból és sablonokból (`.doc`, `.dot`) szerkeszthető DOCX-, a régi PowerPoint-bemutatókból (`.ppt`) pedig PPTX-példány készül. Az első mentéskor kiválaszthatja a másolat helyét; az eredeti fájl változatlan marad. Ha a mellékelt LibreOffice nem érhető el, az alkalmazás az [Office parancssori eszköz](../../packages/cli/README.md) importálóit használja. Ilyenkor például a PowerPoint-animációk és az előadói jegyzetek kimaradhatnak.

A Hancom `.hwp` és `.hwpx` fájljai DOCX-példányként nyílnak meg. Az átalakítás a szöveget, a táblázatokat, a képeket, valamint a fej- és lábléceket kezeli. A képletek, a lábjegyzetek és a beágyazott objektumok kimaradhatnak. Ugyanez a művelet helyben parancssorból is elérhető: `genoffice convert minutes.hwp --to docx`. A támogatás részleteit a [fájlformátumok táblázata](../go1/FILE_FORMAT_MATRIX.md) ismerteti.

## Fejlesztés

Node.js 22 vagy újabb verzió, npm 10 vagy újabb verzió, valamint Rust és Cargo szükséges. Az Electron fordításához az operációs rendszer fejlesztői eszközei is kellenek; macOS-en az OCR-segédprogram csomagolásához telepítse az Xcode parancssori eszközeit.

```bash
npm install
npm run fixtures
npm run dev
```

A `npm run dev:docs` csak a dokumentumszerkesztőt indítja el. A teljes csomag fordításához futtassa a `npm run build:all` parancsot. Egyetlen szerkesztő külön is fordítható, például: `npm run build -w @genoffice/sheets`. Az ellenőrzések parancsai: `npm run typecheck`, `npm run lint`, `npm test` és `npm run licenses`.

## Telepítőcsomagok és frissítések

Helyi, aláírás nélküli csomagot a `npm run dist:mac` (DMG és ZIP), `npm run dist:win` (NSIS), illetve a `npm run dist:linux` (AppImage, DEB és RPM) paranccsal készíthet. A Windows-telepítőt Windowson vagy a megfelelő Windows-segédprogrammal kell fordítani.

A Linux-csomag alapértelmezés szerint x64-es. ARM64 esetén állítsa be a `GENOFFICE_LINUX_ARM64=1` változót, és a csomagolás előtt fordítsa le a Sheets segédprogramját ARM64 Linuxon vagy az `aarch64-unknown-linux-gnu` Cargo-célra. A közzétett Linux-letöltések és frissítések jelenleg x64-esek. KDE Plasma alatt a DEB- vagy RPM-csomag telepítésével a Dolphin **Új létrehozása** menüjéből üres dokumentumot, táblázatot vagy bemutatót is készíthet.

Az alkalmazás a csomagoláskor megadott `UNIWORK_UPDATE_URL` címről keresi a frissítéseket. Ha nincs beállítva ilyen cím, nincs automatikus frissítés. A Mac-alkalmazás az új verzió telepítőjét a UniWork letöltési kiszolgálójáról ajánlja fel. Az alkalmazás nem gyűjt használati statisztikát; lásd az [adatvédelmi tájékoztatót](../../PRIVACY.md).

## Eredet és licencek

Az alapprojektet a Mainfunc, Inc. fejleszti. A nyílt forráskódú magra az [Apache License 2.0](../../LICENSE) vonatkozik. Az `ee/` könyvtár külön vállalati licenc alá tartozik. A GenOffice és a Genspark neve és emblémája a Mainfunc, Inc. védjegye; ezek használatára az Apache-licenc nem ad engedélyt.

A `genoffice` parancs, az MCP-kiszolgálók neve és az `@genoffice/*` npm-csomagnevek megmaradtak a GenOffice frissítéseinek átvételéhez. További információ: [szerzői jogi közlemény](../../NOTICE), [a GenOffice-változások átvétele](../upstream/UPSTREAM_SYNC.md), [külső összetevők és betűtípusok licencei](../go1/LICENSE_AUDIT.md).
