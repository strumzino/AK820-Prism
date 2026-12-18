import * as ResEdit from 'resedit';
import fs from 'node:fs';
const { version } = JSON.parse(fs.readFileSync('src/package.json', 'utf8'));
const parts = version.split('.').map(Number);
if (!/^\d+\.\d+\.\d+$/.test(version) || parts.some((n) => n > 65535) || parts.join('.') !== version)
  throw Error('Use a Windows-compatible major.minor.patch version in src/package.json.');
const exe = ResEdit.NtExecutable.from(fs.readFileSync('win/electron.exe'), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);
const img = ResEdit.Data.IconFile.from(fs.readFileSync('src/icon.ico'));
for (const g of ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)) {
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    g.id,
    g.lang,
    img.icons.map((i) => i.data),
  );
}
for (const info of ResEdit.Resource.VersionInfo.fromEntries(res.entries)) {
  info.setFileVersion(...parts, 0, 1033);
  info.setProductVersion(...parts, 0, 1033);
  info.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      ProductName: 'Prism AK820',
      FileDescription: 'Prism for the AK820 Pro',
      CompanyName: 'Prism',
      InternalName: 'Prism',
      OriginalFilename: 'Prism.exe',
      LegalCopyright: 'Prism. Electron runtime copyright OpenJS Foundation and contributors.',
    },
  );
  info.outputToResourceEntries(res.entries);
}
res.outputResource(exe);
fs.writeFileSync('win/Prism.exe', Buffer.from(exe.generate()));
