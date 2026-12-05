import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if(process.platform!=='darwin')throw new Error('macOS is required to build the launcher application');
const project=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const dist=join(project,'dist'),target=join(dist,'Personal Harness.app');
const staging=join(dist,`.Personal Harness.build-${process.pid}.app`);
const moduleCache=join(dist,`.swift-module-cache-${process.pid}`);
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
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>\n`);
  const node=join(runtime,'node');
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
  execFileSync('/usr/bin/codesign',['--force','--sign','-',node],{stdio:'inherit'});
  execFileSync('/usr/bin/codesign',['--force','--deep','--sign','-',staging],{stdio:'inherit'});
  execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',staging],{stdio:'inherit'});
  if(existsSync(target))rmSync(target,{recursive:true,force:true});
  renameSync(staging,target);
  rmSync(moduleCache,{recursive:true,force:true});
  console.log(`Built ${target}`);
}catch(error){rmSync(staging,{recursive:true,force:true});rmSync(moduleCache,{recursive:true,force:true});throw error;}
