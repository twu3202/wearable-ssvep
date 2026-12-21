# SPDX-License-Identifier: Apache-2.0
"""Assemble a new local iOS workspace using a separately installed Rokid 1.0.4 sample."""
import argparse
import plistlib
import re
from pathlib import Path
import shutil
import zipfile


def prepare(sample, apk, dest):
    ios = Path(__file__).resolve().parent
    page = ios.parent / 'docs/jam.html'
    if dest == sample or sample in dest.parents or dest.exists():
        raise ValueError("Choose a new output directory outside the sample")
    if 'RGCxrClient (1.0.4)' not in (sample / 'Podfile.lock').read_text():
        raise ValueError("Expected an installed RGCxrClient 1.0.4 sample")
    with zipfile.ZipFile(apk) as z:
        if not any(name.endswith('/libcxr-bridge-jni.so') for name in z.namelist()):
            raise ValueError("Build :stage:assembleDebug with -PstageCxr=true first")
        if not any(b'Lcom/eegdrone/stage/JamActivity;' in z.read(name)
                   for name in z.namelist() if name.endswith('.dex')):
            raise ValueError("No JamActivity in the supplied APK")
    demo = Path("CXRClientDemo")
    required = ['Podfile', 'Podfile.lock', 'Pods', 'CXRClientDemo.xcodeproj',
                'CXRClientDemo.xcworkspace', demo / 'Base.lproj', demo / 'Assets.xcassets']
    for item in required:
        if not (sample / item).exists():
            raise ValueError(f'Missing {item}')
    plist = plistlib.loads((sample / demo / 'Info.plist').read_bytes())
    plist['NSMicrophoneUsageDescription'] = '用于本机分析演奏节奏，生成跟拍伴奏。'
    plist['CFBundleDisplayName'] = 'Wearable Jam'
    dest.mkdir(parents=True)
    for item in required:
        if (sample / item).is_dir():
            shutil.copytree(sample / item, dest / item,
                            ignore=shutil.ignore_patterns('xcuserdata', '.DS_Store', 'build'))
        else:
            shutil.copy2(sample / item, dest / item)
    # Xcode 27 rejects the older pod deployment targets in this sample.
    # Align only the generated copy with the app's deployment target.
    project = dest / 'Pods/Pods.xcodeproj/project.pbxproj'
    project.write_text(re.sub(r'IPHONEOS_DEPLOYMENT_TARGET = (?:1[0-5]|[89])\.\d+;',
                              'IPHONEOS_DEPLOYMENT_TARGET = 16.6;', project.read_text()))
    target = dest / demo
    (target / 'Info.plist').write_bytes(plistlib.dumps(plist))
    for swift in (ios / 'Jam').glob('*.swift'):
        shutil.copy2(swift, target / swift.name)
    shutil.copy2(page, target / 'jam.html')
    shutil.copy2(apk, target / 'stage-cxr.apk')
    print(dest / 'CXRClientDemo.xcworkspace')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ['sample', 'apk', 'dest']:
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    prepare(args.sample.resolve(), args.apk.resolve(), args.dest.resolve())
