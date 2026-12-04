"""Run dialog handling logic without an emulator; never import the release entry."""
import ast
import xml.etree.ElementTree as ET
from pathlib import Path

source=Path('scripts/test-signed-android-login.py').read_text()
tree=ast.parse(source)
names={'close_known_quickstep_dialog','label','fields'}
module=ast.Module(body=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in names],type_ignores=[])
actions=[]
class Output:
    def __truediv__(self,path):
        return self
    def write_bytes(self,data):
        actions.append('xml')
sdk=b'36'
def adb(*args):
    return sdk if args[-1]=='ro.build.version.sdk' else b'<hierarchy/>'
env={'quickstep_dialogs_closed':0,'adb':adb,'screenshot':lambda name:actions.append(name),'tap':lambda node:actions.append('tap'),'OUT':Output(),'PACKAGE':'ru.lektrus.board'}
exec(compile(module,'dialog-guard','exec'),env)
close=env['close_known_quickstep_dialog']
def node(text='',package='android',cls='',enabled='true'):
    return ET.Element('node',{'text':text,'package':package,'class':cls,'enabled':enabled})
button=node('Close app')
for title in ("Lektrus isn't responding","System UI isn't responding","Quickstep has stopped"):
    assert not close([node(title),button])
assert not close([node("Quickstep isn't responding",'ru.lektrus.board'),button])
assert not close([node("Quickstep isn't responding"),node('Close app','ru.lektrus.board')])
assert not close([node("Quickstep isn't responding"),node('Close app',enabled='false')])
sdk=b'30'
assert not close([node("Quickstep isn't responding"),button])
assert not actions
sdk=b'36'
for i in range(3):
    assert close([node("Quickstep isn't responding"),button])
assert actions.count('tap')==3
try:
    close([node("Quickstep isn't responding"),button])
except AssertionError:
    pass
else:
    raise AssertionError('Repeated system ANR must fail')
edit=lambda pkg:node(package=pkg,cls='android.widget.EditText')
assert env['fields']([edit('android'),edit('android')]) is None
assert len(env['fields']([edit('ru.lektrus.board'),edit('ru.lektrus.board')]))==2
print('Quickstep guard: exact system dialog only, bounded retry, Lektrus-owned fields required.')
