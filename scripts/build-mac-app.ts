import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if(process.platform!=='darwin')throw new Error('macOS is required to build the launcher application');
const project=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const dist=join(project,'dist'),target=join(dist,'Personal Harness.app');
const helperTarget=join(dist,'Open Computer Use.app');
const staging=join(dist,`.Personal Harness.build-${process.pid}.app`);
const moduleCache=join(dist,`.swift-module-cache-${process.pid}`);
const iconset=join(dist,`.PersonalHarness-${process.pid}.iconset`);
if(!existsSync(join(project,'web/dist/index.html')))throw new Error('run pnpm web:build first');
mkdirSync(dist,{recursive:true});
try{
  const contents=join(staging,'Contents'),resources=join(contents,'Resources');
  const service=join(resources,'service'),runtime=join(resources,'runtime');
  mkdirSync(join(contents,'MacOS'),{recursive:true});
  mkdirSync(runtime,{recursive:true});
  mkdirSync(service,{recursive:true});
  writeFileSync(join(contents,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Personal Harness</string>
<key>CFBundleDisplayName</key><string>Personal Harness</string>
<key>CFBundleIdentifier</key><string>local.personal-harness.launcher</string>
<key>CFBundleExecutable</key><string>PersonalHarness</string>
<key>CFBundleIconFile</key><string>PersonalHarness.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>\n`);
  const node=join(runtime,'node');
  mkdirSync(iconset,{recursive:true});
  const logo=join(project,'assets/personal-harness-logo.png');
  for(const size of [16,32,128,256,512]){
    for(const scale of [1,2]){
      const filename=`icon_${size}x${size}${scale===2?'@2x':''}.png`;
      execFileSync('/usr/bin/sips',['-z',String(size*scale),String(size*scale),logo,
        '--out',join(iconset,filename)],{stdio:'ignore'});
    }
  }
  // Some Command Line Tools builds reject otherwise valid iconsets. ICNS PNG
  // entries are simple length-prefixed blocks, which macOS reads directly.
  const entries: [string,string][]=[
    ['icp4','icon_16x16.png'],['icp5','icon_32x32.png'],
    ['icp6','icon_32x32@2x.png'],['ic07','icon_128x128.png'],
    ['ic08','icon_256x256.png'],['ic09','icon_512x512.png'],
    ['ic10','icon_512x512@2x.png']];
  const blocks=entries.map(([type,name])=>{
    const image=readFileSync(join(iconset,name));
    const header=Buffer.alloc(8);
    header.write(type,0,4,'ascii');header.writeUInt32BE(image.length+8,4);
    return Buffer.concat([header,image]);
  });
  const header=Buffer.alloc(8);
  header.write('icns',0,4,'ascii');
  header.writeUInt32BE(blocks.reduce((size,block)=>size+block.length,8),4);
  writeFileSync(join(resources,'PersonalHarness.icns'),Buffer.concat([header,...blocks]));
  rmSync(iconset,{recursive:true,force:true});
  copyFileSync(process.execPath,node);chmodSync(node,0o755);
  cpSync(join(project,'src'),join(service,'src'),{recursive:true});
  cpSync(join(project,'web/dist'),join(service,'web/dist'),{recursive:true});
  cpSync(join(project,'node_modules'),join(service,'node_modules'),
    {recursive:true,dereference:false,verbatimSymlinks:true});
  copyFileSync(join(project,'package.json'),join(service,'package.json'));
  const olderSdk='/Library/Developer/CommandLineTools/SDKs/MacOSX15.4.sdk';
  const sdk=existsSync(olderSdk)?olderSdk:execFileSync('/usr/bin/xcrun',
    ['--sdk','macosx','--show-sdk-path'],{encoding:'utf8'}).trim();
  execFileSync('/usr/bin/swiftc',['-sdk',sdk,'-module-cache-path',moduleCache,
    '-O','-target',`${process.arch}-apple-macosx14.0`,
    join(project,'launcher/MacLauncher.swift'),'-o',join(contents,'MacOS/PersonalHarness')],{stdio:'inherit'});
  const picker=join(resources,'FolderPicker.app'),pickerContents=join(picker,'Contents');
  mkdirSync(join(pickerContents,'MacOS'),{recursive:true});
  writeFileSync(join(pickerContents,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Personal Harness Folder Picker</string>
<key>CFBundleIdentifier</key><string>local.personal-harness.folder-picker</string>
<key>CFBundleExecutable</key><string>FolderPicker</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
</dict></plist>\n`);
  execFileSync('/usr/bin/swiftc',['-sdk',sdk,'-module-cache-path',moduleCache,
    '-O','-target',`${process.arch}-apple-macosx14.0`,
    join(project,'launcher/FolderPicker.swift'),'-o',join(pickerContents,'MacOS/FolderPicker')],{stdio:'inherit'});
  execFileSync('/usr/bin/codesign',['--force','--sign','-',picker],{stdio:'inherit'});
  execFileSync('/usr/bin/codesign',['--force','--sign','-',node],{stdio:'inherit'});
  // Sign only the launcher. A deep re-sign would replace the native MCP helper's
  // Developer ID signature and break macOS Screen Recording consent.
  execFileSync('/usr/bin/codesign',['--force','--sign','-',staging],{stdio:'inherit'});
  execFileSync('/usr/bin/codesign',['--verify','--strict',staging],{stdio:'inherit'});
  if(existsSync(target))rmSync(target,{recursive:true,force:true});
  renameSync(staging,target);
  const helperSource=join(project,'node_modules','@opensymph','open-computer-use',
    'dist','Open Computer Use.app');
  if(existsSync(helperTarget))rmSync(helperTarget,{recursive:true,force:true});
  cpSync(helperSource,helperTarget,{recursive:true,dereference:true});
  rmSync(moduleCache,{recursive:true,force:true});
  console.log(`Built ${target} and ${helperTarget}`);
}catch(error){rmSync(staging,{recursive:true,force:true});rmSync(moduleCache,{recursive:true,force:true});rmSync(iconset,{recursive:true,force:true});throw error;}
