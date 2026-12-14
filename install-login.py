"""Install the local Anthias server for the current macOS user, without a tunnel."""
import os
import pathlib
import plistlib
import shutil
import subprocess

root = pathlib.Path(__file__).resolve().parent
home = pathlib.Path.home()
store = home / '.anthias'
store.mkdir(exist_ok=True, mode=0o700)
label = 'local.anthias.server'
domain = f'gui/{os.getuid()}'
path = home / 'Library' / 'LaunchAgents' / (label + '.plist')
path.parent.mkdir(exist_ok=True)
node = shutil.which('node')
if not node:
    raise SystemExit('Node.js 24 이상이 필요합니다.')
bins = [str(pathlib.Path(p).parent) for exe in ['node', 'codex', 'agy', 'claude', 'grok', 'git'] if (p := shutil.which(exe))]
env = {'PATH': ':'.join(dict.fromkeys(bins + ['/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin']))}
data = dict(Label=label, WorkingDirectory=str(root), ProgramArguments=[node, str(root/'server.js')],
            EnvironmentVariables=env, RunAtLoad=True, KeepAlive=True, ThrottleInterval=15,
            StandardOutPath=str(store/'server.log'), StandardErrorPath=str(store/'error.log'))
path.write_bytes(plistlib.dumps(data))
subprocess.run(['launchctl','bootout',domain+'/'+label],capture_output=True)
subprocess.run(['launchctl','bootstrap',domain,str(path)],check=True)
