// Builds the debug APK with Gradle and copies it to mobile/dist/projek.apk.
// Needs JDK 21+ (Android Studio's bundled JBR is used when JAVA_HOME is not set) and the Android SDK.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const android = path.join(root, 'android');
const win = process.platform === 'win32';
const env = { ...process.env };

if (!env.JAVA_HOME) {
  const candidates = win
    ? ['C:/Program Files/Android/Android Studio/jbr', 'C:/Program Files/Android/Android Studio1/jbr']
    : ['/Applications/Android Studio.app/Contents/jbr/Contents/Home', '/opt/android-studio/jbr'];
  const jbr = candidates.find((p) => fs.existsSync(path.join(p, 'bin', win ? 'java.exe' : 'java')));
  if (jbr) env.JAVA_HOME = jbr;
}
if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT) {
  const sdk = win ? path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk') : path.join(os.homedir(), 'Android', 'Sdk');
  if (fs.existsSync(sdk)) env.ANDROID_HOME = sdk;
}
console.log('JAVA_HOME =', env.JAVA_HOME || '(sistem)', '| ANDROID_HOME =', env.ANDROID_HOME || env.ANDROID_SDK_ROOT || '(tidak ada)');

const gradlew = path.join(android, win ? 'gradlew.bat' : 'gradlew');
const r = spawnSync(gradlew, ['assembleDebug', '--no-daemon'], { cwd: android, env, stdio: 'inherit', shell: win });
if (r.status !== 0) process.exit(r.status || 1);

const apk = path.join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const out = path.join(root, 'dist', 'projek.apk');
fs.copyFileSync(apk, out);
console.log(`APK siap: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
