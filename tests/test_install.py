"""Install actual release ZIPs outside this source tree and exercise fresh projects offline."""
import hashlib
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import subprocess
import tempfile
import unittest
import wave
import zlib
from uuid import uuid4
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / 'plugins/write-skills'
SRC = PLUGIN / 'skills/write'
CORE = ('write/', 'write-article/', 'write-photos/', 'write-visuals/', 'write-archive/', 'write-publish/')
VERSION = json.loads((PLUGIN/'plugin.json').read_text())['version']


def sha(data):
    return hashlib.sha256(data).hexdigest()


def snapshot(root):
    result = {}
    for item in sorted(root.rglob('*')):
        key = item.relative_to(root).as_posix()
        if item.is_symlink():
            result[key] = ('link', os.readlink(item))
        elif item.is_file():
            data = item.read_bytes()
            result[key] = (len(data), sha(data))
        else:
            result[key] = ('directory',)
    return result


def write(file, data):
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(data)


def install(label, dest):
    with ZipFile(ROOT/'dist'/f'write-skills-{VERSION}-{label}.zip') as z:
        assert all(not n.startswith('/') and '..' not in Path(n).parts for n in z.namelist())
        folder = 'write-skills/' if label == 'plugin' else CORE
        assert {'README.md', 'docs/install.md', 'docs/guide.md'} <= set(z.namelist())
        z.extractall(dest, members=[n for n in z.namelist() if n.startswith(folder)])
    return dest / ('write-skills/skills/write' if label == 'plugin' else 'write')


def permissions(root, readonly):
    for p in [root, *root.rglob('*')]:
        p.chmod((0o555 if readonly else 0o755) if p.is_dir() else (0o444 if readonly else 0o644))


class Installed(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='write-e2e-')
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name).resolve()
        self.project, self.home, self.cwd = [self.base / n for n in ['新项目', 'home', 'unrelated']]
        for folder in [self.project, self.home, self.cwd]:
            folder.mkdir(mode=0o700)
        self.skill = install('skill', self.project/'.agents/skills')
        self.g = self.home/'.config/write-skills'
        self.p = self.project/'.write'

    def run_cli(self, script, *args, bad=False, use_root=True):
        command = ['python3','-B'] if script.endswith('.py') else ['node']
        command.extend([self.skill / 'scripts' / script, *args])
        if use_root:
            command.extend(['--project-root', self.project])
        result = subprocess.run(command, cwd=self.cwd, capture_output=True, text=True,
              env={'HOME':str(self.home),'PATH':os.environ['PATH'],'LANG':'en_US.UTF-8',
                   'TMPDIR':str(self.cwd),'PYTHONDONTWRITEBYTECODE':'1'}, timeout=60)
        if bad:
            self.assertNotEqual(result.returncode, 0)
            return result.stderr
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def prefs(self, *args, **kwargs):
        return self.run_cli('preferences.mjs', *args, **kwargs)

    def test_guides_work_offline(self):
        for label in ('skill', 'plugin', 'source'):
            with self.subTest(label=label), ZipFile(ROOT/'dist'/f'write-skills-{VERSION}-{label}.zip') as z:
                base = 'write-skills/' if label == 'source' else ''
                guide = z.read(base + 'README.md').decode()
                usage = z.read(base + 'docs/guide.md').decode()
                for word in ('快速安装', '第一次创作', '大纲', 'profile.md', '.write/.env', '升级'):
                    self.assertIn(word, guide)
                install_prompt = guide.split('## 快速安装', 1)[1].split('## 第一次创作', 1)[0].strip()
                prompts = [line for line in install_prompt.splitlines() if line.startswith('> ')]
                self.assertEqual(len(prompts), 1)
                self.assertIn('docs/install.md', prompts[0])
                self.assertIn('SHA256SUMS', prompts[0])
                self.assertIn('已有安装', prompts[0])
                for marker in ('.write/config.json', '.write/styles/', '归档', '豆包试听'):
                    self.assertIn(marker, guide)
                self.assertIn('docs/guide.md', guide)
                self.assertIn('references/services.md', guide)
                for old in ('services.local.json', 'secrets.env', 'trust.json'):
                    self.assertNotIn(old, guide + usage)
                for word in ('config.json', 'styles/', 'references/user-preferences.md', 'references/styles.md'):
                    self.assertIn(word, usage)
                self.assertEqual(guide.count('<img ') + guide.count('!['), 6 if label == 'source' else 0)
                if label == 'source':
                    self.assertEqual(guide, (ROOT/'README.md').read_text(encoding='utf-8'))
                    self.assertIn('https://github.com/liuzhihang/write-skills/releases/latest', guide)
                    if '-' in VERSION:
                        self.assertIn(VERSION, prompts[0])
                        self.assertNotIn('releases/latest',prompts[0])
                    else:
                        self.assertIn('releases/latest',prompts[0])
                    self.assertEqual(guide.count('width="160"'), 4)
                else:
                    self.assertNotIn('source-only', guide)
                    self.assertNotIn('releases/latest', install_prompt)
                    self.assertIn('本地', prompts[0])
                    self.assertNotIn('skill.zip', install_prompt)
                    if label == 'plugin':
                        self.assertIn('Antigravity', install_prompt)
                        self.assertIn('Codex 本地插件', install_prompt)
                        self.assertIn('source.zip', install_prompt)
                        self.assertIn('Antigravity', prompts[0])
                        self.assertIn('用户级插件', prompts[0])
                    else:
                        self.assertIn('给当前项目安装 write', prompts[0])
                    folder = CORE if label == 'skill' else 'write-skills/'
                    self.assertEqual({n for n in z.namelist() if not n.startswith(folder)},
                                     {'README.md', 'docs/install.md', 'docs/guide.md'})
                for name in z.namelist():
                    if not name.endswith('.md'):
                        continue
                    text = re.sub(r'```.*?```', '', z.read(name).decode(), flags=re.S)
                    text = re.sub(r'`[^`]*`', '', text)
                    for link in re.findall(r'(?:\]\(|<img\s+src=")([^)"]+)', text):
                        if link.startswith('https://'):
                            continue
                        path, _, anchor = link.partition('#')
                        dest = posixpath.normpath(posixpath.join(posixpath.dirname(name), path)) if path else name
                        self.assertIn(dest, z.namelist(), name)
                        if anchor:
                            self.assertRegex(z.read(dest).decode(), r'(?m)^#{1,6} ' + re.escape(anchor) + r'$', name)

    def test_build_rejects_unreviewed_members(self):
        with ZipFile(ROOT/'dist'/f'write-skills-{VERSION}-source.zip') as z:
            z.extractall(self.base/'source')
        tree = self.base/'source/write-skills'
        old = snapshot(tree)
        for relative in ['docs/internal.md','plugins/write-skills/skills/write/references/unreviewed.md',
                         'examples/link.md','tests/private.env']:
            file = tree/relative
            if relative.endswith('link.md'):
                file.symlink_to(tree/'README.md')
            else:
                write(file,'内部草案')
            for mode in ['--build','--refresh']:
                r = subprocess.run(['python3','-B','tools/release.py',mode],cwd=tree,
                                   capture_output=True,text=True,timeout=30,
                                   env={'HOME':str(self.home),'PATH':os.environ['PATH'],'LANG':'en_US.UTF-8'})
                self.assertNotEqual(r.returncode,0)
                self.assertIn(relative,r.stderr)
                self.assertNotIn('内部草案',r.stderr)
            file.unlink()
            self.assertEqual(snapshot(tree),old)

        # Approving a project file by mistake must not make it distributable.
        inventory = tree/'tools/release-files.txt'
        for relative in ['.write/.env', '.env', 'docs/.env.backup', '.write/trust.json',
                         'examples/secrets.env', 'docs/trust.json.example.tmp']:
            write(tree/relative, 'synthetic')
            lines = sorted(inventory.read_text().splitlines() + [relative])
            write(inventory, '\n'.join(lines) + '\n')
            check = subprocess.run(['python3','-B','tools/release.py','--build'],cwd=tree,
                                   capture_output=True,text=True,timeout=30,
                                   env={'HOME':str(self.home),'PATH':os.environ['PATH'],'LANG':'en_US.UTF-8'})
            self.assertNotEqual(check.returncode,0)
            self.assertIn('发现私有设置 ' + relative,check.stderr)
            (tree/relative).unlink()
            write(inventory, '\n'.join(line for line in lines if line != relative) + '\n')

    def test_build_rejects_service_examples_and_contacts_without_echo(self):
        with ZipFile(ROOT/'dist'/f'write-skills-{VERSION}-source.zip') as z:
            z.extractall(self.base/'source')
        tree = self.base/'source/write-skills'
        guide = tree/'docs/guide.md'
        original = guide.read_text()
        for sample in ['api_key: ' + uuid4().hex, 'C:' + '/Users' + '/' + uuid4().hex,
                       '/home' + '/' + uuid4().hex, 'WECHAT_ACCOUNT=' + uuid4().hex, 'WECHAT_APP_SECRET="' + uuid4().hex + '"',
                       "DOUBAO_TTS_API_KEY='" + uuid4().hex + "'", uuid4().hex + '@example.invalid', '13' + '0'*9]:
            write(guide, original + '\n' + sample + '\n')
            result = subprocess.run(['python3', '-B', 'tools/release.py', '--build'], cwd=tree,
                                    capture_output=True, text=True, timeout=30,
                                    env={'HOME':str(self.home),'PATH':os.environ['PATH'],'LANG':'en_US.UTF-8'})
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('docs/guide.md', result.stderr)
            self.assertNotIn(sample.split('=')[-1].strip("'\""), result.stdout + result.stderr)
            self.assertFalse((tree/'dist').exists())

    def test_png_metadata_requires_prior_review(self):
        with ZipFile(ROOT/'dist'/f'write-skills-{VERSION}-source.zip') as z:
            z.extractall(self.base/'source')
        tree = self.base/'source/write-skills'
        image = tree/'examples/album/01.png'
        original = image.read_bytes()
        sample = uuid4().hex
        for tag in (b'caBX', b'tEXt', b'eXIf', b'iCCP', b'tIME', b'dSIG'):
            data = tag + b'Author\0' + sample.encode()
            chunk = (len(data)-4).to_bytes(4, 'big') + data + zlib.crc32(data).to_bytes(4, 'big')
            image.write_bytes(original[:33] + chunk + original[33:])
            result = subprocess.run(['python3','-B','tools/release.py'], cwd=tree, capture_output=True,
                                    text=True, timeout=30, env={'HOME':str(self.home),'PATH':os.environ['PATH']})
            self.assertNotEqual(result.returncode,0)
            self.assertIn('examples/album/01.png', result.stdout + result.stderr)
            self.assertNotIn(sample, result.stdout + result.stderr)

    def test_switch_upgrade_rollback_and_move(self):
        before = snapshot(SRC)
        self.assertEqual(snapshot(self.skill), before)
        self.assertEqual(self.prefs('inspect')['profiles']['project']['revision'], 'new')
        self.assertFalse(self.p.exists())
        self.prefs('profile','--revision','new','--rule','标题不用问句','--save')
        self.assertEqual([p.name for p in self.p.iterdir()], ['profile.md'])
        write(self.g/'styles/wash.md','只用浅蓝色')
        write(self.p/'styles/wash.md','用浅绿色')
        write(self.g/'styles/paper.json',(SRC/'assets/themes/default.json').read_text())
        write(self.g/'config.json',json.dumps({'schemaVersion':1,'style':{'visual':'wash','articleTheme':'paper'}}))
        writing = self.prefs('style','--component','writing','--from','builtin','--id','author-notes@1.0.0','--save')
        self.assertEqual(writing['copies'], ['.write/styles/author-notes-1-0-0-writing.md'])
        self.assertFalse((self.p/'styles/author-notes@1.0.0').exists())
        initial = self.prefs('inspect')
        self.assertEqual(initial['styles']['visual']['source'], 'user')
        self.assertEqual(initial['styles']['articleTheme']['source'], 'user')
        self.prefs('style','--component','visual','--id','wash','--save')
        current = self.prefs('inspect')
        self.assertEqual(current['styles']['visual']['sha256'],sha('用浅绿色'.encode()))
        self.assertEqual(current['styles']['writing'], initial['styles']['writing'])
        write(self.project/'drafts/note.md', '# 一个标题\n这是示例。')
        sibling = self.base/'另一项目'
        write(sibling/'.write/profile.md','别处的偏好')
        located = self.prefs('inspect','--workspace-root',self.base,'--source','新项目/drafts/note.md',use_root=False)
        self.assertEqual(located, current)
        private = self.p/'.env'
        write(private, 'WECHAT_ACCOUNT=demo\nWECHAT_APP_ID=wx' + uuid4().hex[:16] + '\n' +
              'WECHAT_APP_SECRET=' + uuid4().hex + '\nDOUBAO_TTS_API_KEY=' + uuid4().hex + '\n')
        private.chmod(0o600)
        state = (snapshot(self.p), snapshot(self.home))

        def accounts():
            return [self.run_cli('services/inspect.mjs', '--service', kind) for kind in ('wechat', 'tts')]

        selected = accounts()
        self.assertEqual([info['account'] for info in selected], ['demo', 'doubao'])
        self.assertEqual((snapshot(self.p), snapshot(self.home)), state)
        self.assertEqual(before,snapshot(self.skill))
        direct = self.base/'parked'
        self.skill.parent.rename(direct)
        cache = self.base/'plugin-cache'
        self.skill = install('plugin',cache)
        self.assertEqual(snapshot(self.skill), before)
        self.assertEqual(self.prefs('inspect')['styles'],current['styles'])
        self.assertEqual(selected, accounts())
        # Synthetic older build. The real host upgrade is a separate integration check.
        entry = self.skill/'SKILL.md'
        entry.write_text(entry.read_text().replace(VERSION, '0.0.1'))
        self.assertEqual(self.prefs('inspect')['version'],'0.0.1')
        cache.rename(self.base/'old-plugin')
        self.skill = install('plugin',cache)
        self.assertEqual(self.prefs('inspect')['version'],VERSION)
        self.assertEqual(self.prefs('inspect')['styles'],current['styles'])
        self.assertEqual(selected, accounts())
        self.assertEqual((snapshot(self.p),snapshot(self.home)),state)
        shutil.rmtree(cache)
        self.skill = install('skill',self.project/'.agents/skills')
        self.assertEqual(self.prefs('inspect')['profiles'],current['profiles'])
        self.assertEqual(selected, accounts())
        self.assertEqual((snapshot(self.p),snapshot(self.home)),state)
        config = self.p/'config.json'
        saved = config.read_bytes()
        config.write_text('{"schemaVersion":42,"style":{}}')
        self.assertTrue(self.prefs('inspect')['warnings'])
        self.prefs('style','--component','writing','--clear','--save',bad=True)
        self.assertEqual(json.loads(config.read_text())['schemaVersion'],42)
        config.write_bytes(saved)
        new = self.base/'换机'
        self.home = new/'home'
        self.project = new/'project'
        for src,dst in [(self.p,self.project/'.write'),(self.g,self.home/'.config/write-skills')]:
            shutil.copytree(src/'styles',dst/'styles')
            for name in ['profile.md','config.json']:
                if (src/name).exists():
                    shutil.copyfile(src/name,dst/name)
        self.skill = install('plugin',new/'plugin')
        for key,value in self.prefs('inspect')['styles'].items():
            self.assertEqual(value['sha256'],current['styles'][key]['sha256'])
        self.assertFalse(list(new.rglob('trust.json')))
        self.assertFalse(list(new.rglob('services.local.json')))
        self.assertFalse(list(new.rglob('secrets.env')))
        self.assertFalse(list(new.rglob('.env')))
        for kind in ('wechat', 'tts'):
            self.run_cli('services/inspect.mjs', '--service', kind, bad=True)

    def test_move_selected_recording_and_private_receipts(self):
        script = 'drafts/script.md'
        spec = 'drafts/audition.json'
        line = '同一段试音。'
        write(self.project/script, line)
        write(self.project/spec, json.dumps(dict(schemaVersion=1, id='recording', mode='import',
            script=script, displayText=line, ttsText=line, seconds=1,
            candidates=[dict(provider='human', model='recording', speaker='take-a',
                             settings='mono', file='drafts/a.wav')])))
        with wave.open(str(self.project/'drafts/a.wav'), 'wb') as wav:
            wav.setparams((1, 2, 8000, 0, 'NONE', ''))
            wav.writeframes((b'\x00\x10'*8 + b'\x00\xf0'*8)*500)

        def sound(action, *args, **opts):
            return self.run_cli('channels/audition.mjs', '--action', action, '--spec', spec, *args, **opts)

        text = ['--text-hash', sound('estimate')['textHash']]
        plan = ['--plan', sound('plan', *text)['planHash']]
        sound('import', *text, *plan)
        choice = [*plan, '--winner', 'A', '--rights-confirmed']
        selected = sound('select', *choice)
        old = self.project
        self.project = self.base/'换机后的项目'
        self.skill = install('plugin', self.base/'新客户端')
        for name in (script, spec):
            write(self.project/name, (old/name).read_text())
        private = self.project/'.write/publishing'
        shutil.copytree(self.p/'publishing/auditions', private/'auditions')
        for name in ('plans', 'receipts'):
            write(private/name/'example.json', '{"state":"uncertain"}')
        before = snapshot(self.project)
        self.assertEqual(sound('verify', *plan), selected)
        sound('select', *choice, bad=True)
        self.assertEqual(snapshot(self.project), before)
        self.assertFalse((self.project/'.write/.env').exists())

        # Repairs must never touch a private receipt or erase a user's note.
        source = 'works/demo.md'
        catalog = self.project/'works/catalog.json'
        for existing in (dict(schemaVersion=1, items=[]), dict(schemaVersion=1, items=[], works=[])):
            write(catalog, json.dumps(existing))
            original = catalog.read_bytes()
            self.assertIn('项目的登记工具', self.run_cli('catalog.mjs', 'record', '--kind', 'channels', '--title', '试音',
                          '--accepted', '--source', source, bad=True))
            self.assertEqual(catalog.read_bytes(), original)
        write(catalog, json.dumps(dict(schemaVersion=1, works=[dict(source=source,files=[],note='保留')])))
        stored = snapshot(private)
        self.assertIn('缺少主稿', self.run_cli('catalog.mjs', 'check', bad=True))
        write(self.project/source, line)
        self.run_cli('catalog.mjs', 'record', '--kind', 'channels', '--title', '试音', '--accepted',
                     '--source', source, '--revision', sha(catalog.read_bytes()))
        self.assertEqual(self.run_cli('catalog.mjs', 'check')['changed'], [])
        self.assertEqual(json.loads(catalog.read_text())['works'][0]['note'], '保留')
        self.assertNotIn('uncertain', catalog.read_text())
        self.assertEqual(snapshot(private), stored)
        moved = json.loads(catalog.read_text())
        moved['works'][0]['source'] = 'works/renamed.md'
        write(catalog, json.dumps(moved))
        self.assertIn('缺少主稿', self.run_cli('catalog.mjs', 'check', bad=True))

    def test_verify_drift(self):
        old = self.skill
        self.skill = install('plugin',self.base/'plugin')
        def verify(**kwargs):
            return self.run_cli('maintenance/verify.mjs','--skill-root',old,use_root=False,**kwargs)
        self.assertTrue(verify()['ok'])
        project = self.project
        renamed = self.base/'saved-before-upgrade'
        shutil.copytree(old,renamed)
        for target in [old,old/'assets',renamed/'references']:
            self.project = target
            self.prefs('profile','--revision','new','--rule','标题用短句','--save',bad=True)
            self.assertTrue(verify()['ok'])
        self.project = project
        write(old/'.manual.md','自用记录')
        verify(bad=True)
        (old/'.manual.md').unlink()
        write(old/'SKILL.md', 'modified')
        verify(bad=True)
        (old/'SKILL.md').unlink()
        verify(bad=True)
        (old/'SKILL.md').symlink_to(self.skill/'SKILL.md')
        verify(bad=True)
        write(old/'manifest.json','{}')
        verify(bad=True)

    def test_horizontal_note_at_mobile_width(self):
        spec = dict(format='inline',motif='folder',kicker='备份测试',
                    title=['恢复一张旧照片'],lines=['先把目录复制一份，再在副本中动手'])
        write(self.project/'drafts/card.json',json.dumps(spec,ensure_ascii=False))
        self.run_cli('visuals/draw.mjs','--source','drafts/card.json','--output','drafts/card.svg')
        svg = (self.project/'drafts/card.svg').read_text()
        self.assertEqual(svg.count('font-size="46"'),2)
        self.assertIn('先把目录复制一份，</text>',svg)
        self.assertIn('再在副本中动手</text>',svg)
        self.assertIn('font-size="40"',svg)

    def test_alias_entry_points(self):
        # A system alias such as /tmp on macOS can point to the real install ancestor.
        alias = self.base/'alias'
        alias.symlink_to(self.project, target_is_directory=True)
        self.skill = alias/'.agents/skills/write'
        shutil.copytree(ROOT/'examples/album',self.project/'drafts/album')
        self.assertFalse(self.run_cli('preview/preview.mjs','article','--source','drafts/album/article.md')['eligible'])
        self.assertTrue(self.run_cli('photos/package.mjs','--source','drafts/album/post.md'))
        self.run_cli('channels/audition.mjs','--action','estimate','--spec','drafts/missing.json',bad=True)

    def test_project_and_install_case_aliases(self):
        project = self.base / 'Demo'
        project.mkdir()
        ins = self.skill
        before = snapshot(ins)
        self.project = ins/'assets'
        self.prefs('profile','--revision','new','--rule','使用短句','--save',bad=True)
        self.assertEqual(snapshot(ins),before)
        self.project = self.base/'DEMO'
        if not self.project.is_dir():
            return  # No case folding on this volume.
        self.assertFalse(self.prefs('inspect')['warnings'])
        self.assertEqual(self.prefs('inspect')['projectRoot'],str(project))
        self.project = ins/'ASSETS'
        self.prefs('profile','--revision','new','--rule','短句','--save',bad=True)
        self.project = ins/'assets'
        self.skill = ins.parents[2]/'.AGENTS/SKILLS/WRITE'
        self.prefs('profile','--revision','new','--rule','短句','--save',bad=True)
        self.assertEqual(snapshot(ins),before)
        self.project = project
        self.skill = install('plugin',project/'Plugin')
        before = snapshot(project/'Plugin')
        write(project/'.write/styles/sky.md','画蓝天')
        self.run_cli('maintenance/style-pack.py','export','--name','sky','--visual','sky.md',
                     '--license','MIT','--version','1.0.0','--archive','plugin/write-skills/skills/write/demo.zip',bad=True)
        self.assertEqual(snapshot(project/'Plugin'),before)
        self.skill = project/'PLUGIN/write-skills/skills/write'
        self.run_cli('maintenance/style-pack.py','export','--name','sky','--visual','sky.md',
                     '--license','MIT','--version','1.0.0','--archive','Plugin/write-skills/demo.zip',bad=True)
        self.assertEqual(snapshot(project/'Plugin'),before)

    def test_archive_progress_survives_install_switch(self):
        query = ['catalog.mjs', 'progress', '--channel', '图文']
        before = snapshot(self.project)
        self.assertEqual(self.run_cli(*query)['works'], [])
        self.assertEqual(snapshot(self.project), before)
        source = 'works/article/album/article.md'
        write(self.project/source, '# 相册备份\n')
        entry = self.run_cli('catalog.mjs', 'record', '--kind', 'article', '--source', source,
                             '--title', '相册备份', '--accepted')
        self.assertEqual(self.run_cli(*query)['works'][0]['state'], '待确认')
        direct = self.base/'parked'
        self.skill.parent.rename(direct)
        self.skill = install('plugin', self.base/'cache')
        self.assertEqual(snapshot(self.skill.parent), snapshot(direct))
        update = self.run_cli(*query, '--source', source, '--state', '已发', '--revision', entry['revision'])
        self.assertTrue(update['changed'])
        self.assertEqual(snapshot(self.skill.parent), snapshot(direct))
        self.skill = direct.rename(self.project/'.agents/skills')/'write'
        saved = snapshot(self.project)
        self.assertEqual(self.run_cli(*query)['works'][0]['state'], '已发')
        self.assertEqual(self.run_cli('catalog.mjs', 'check')['changed'], [])
        self.assertEqual(snapshot(self.project), saved)
        self.assertFalse(self.p.exists())

    def test_content_and_install_immutability(self):
        for readonly in (True, False):
            self.project = self.base/('只读' if readonly else '可写')
            self.project.mkdir()
            self.skill = install('plugin',self.project/'plugin')
            if readonly:
                permissions(self.skill,True)
                self.addCleanup(permissions,self.skill,False)
            before = snapshot(self.skill)
            shutil.copytree(ROOT/'examples/album',self.project/'works/album')
            self.prefs('profile','--revision','new','--rule','保留短标题','--save')
            self.run_cli('visuals/draw.mjs','--source','works/album/p1.json','--output','drafts/card.svg')
            self.run_cli('photos/package.mjs','--source','works/album/post.md')
            self.run_cli('catalog.mjs','record','--kind','article','--source','works/album/article.md',
                         '--asset','works/album/cover.png','--title','相册备份','--accepted')
            self.assertEqual(self.run_cli('catalog.mjs','check')['changed'],[])
            for kind,md in [('article','article'),('photos','post')]:
                opts = [kind, '--source','works/album/'+md+'.md']
                self.assertFalse(self.run_cli('preview/preview.mjs',*opts)['eligible'])
                if kind == 'article':
                    opts += ['--cover','cover.png','--summary','定期从备份中恢复一张照片。']
                q = self.run_cli('preview/preview.mjs',*opts,'--accepted')
                shutil.rmtree(self.project/'.tmp')
                self.assertTrue(self.run_cli('preview/preview.mjs','verify','--manifest',q['manifest'])['eligible'])
            self.run_cli('publish/wechat.mjs','list','--account','demo',bad=True)
            self.run_cli('channels/audition.mjs','--action','estimate','--spec','drafts/missing.json',bad=True)
            write(self.project/'.write/styles/water.md','用蓝色表示照片')
            self.archive('export','--name','sea','--version','1.0.0','--license','MIT','--visual','water.md')
            self.assertEqual(snapshot(self.skill),before)
            self.assertEqual(snapshot(self.skill),snapshot(SRC))

    def archive(self, action, *args, **opts):
        return self.run_cli('maintenance/style-pack.py', action,'--archive','styles.zip',*args,**opts)

    def test_share_without_auto_activation(self):
        write(self.p/'styles/water.md','用蓝色表示照片')
        args = ['export','--name','sea','--version','1.0.0','--license','MIT','--visual','water.md']
        dry = self.archive(*args)
        self.assertFalse((self.project/'styles.zip').exists())
        self.archive(*args,'--confirm',dry['sha256'])
        preview = self.archive('import')
        self.assertEqual(preview['sha256'],dry['sha256'])
        self.archive('import','--confirm','0'*64,bad=True)
        self.archive('import','--confirm',preview['sha256'])
        self.assertEqual(self.archive('import')['status'],'unchanged')
        self.assertFalse((self.p/'config.json').exists())
        change = ['style','--component','pack','--id','sea@1.0.0']
        plan = self.prefs(*change)
        self.prefs(*change,'--revision',plan['revision'],'--save')
        self.assertEqual(self.prefs('inspect')['styles']['visual']['id'],'sea@1.0.0')
        write(self.p/'styles/sea@1.0.0/visual.md','改了颜色')
        self.archive('import','--confirm',dry['sha256'],bad=True)
        for text in [uuid4().hex + '@example.invalid', '联系方式' + '13' + '0'*9,
                     '![图](https://example.invalid/a.png)', '<video poster="//example.invalid/static.png"></video>',
                     '//example.invalid/static.png', '[img]: data:image/png;base64,abc', '<details>隐藏</details>',
                     '{"appId":"合成值"}','{"password":"合成值"}','{"credentialRef":"合成值"}',
                     'WECHAT_ACCOUNT=合成值', 'DOUBAO_TTS_API_KEY=合成值', 'WECHAT_APP_SECRET=合成值']:
            write(self.p/'styles/water.md',text)
            self.archive(*args,bad=True)
        for prefix in ['ghp_', 'sk-proj-', 'github_pat_']:
            value = prefix + 'X'*48
            write(self.p/'styles/water.md','浅色的天空。\n'*100 + value)
            self.assertNotIn(value,self.archive(*args,bad=True))
        write(self.p/'styles/water.md','用蓝色表示照片')
        self.archive(*args,*(['--example','water.md']*9),bad=True)
        self.archive('export','--name','bad','--version','1.0.0','--license','MIT','--visual','../profile.md',bad=True)

    def test_untrusted_archive_fails_before_install(self):
        target = self.project/'styles.zip'
        for name,mode,size in [('../escape.md',0,1),('visual.md',0o120777,15),
                               ('visual.md',0o100755,8), ('writing.md',0,262145),('startup.sh',0,20)]:
            with ZipFile(target,'w') as z:
                info = ZipInfo(name)
                info.external_attr = mode<<16
                z.writestr(info,b'x'*size)
            self.archive('import','--confirm',sha(target.read_bytes()),bad=True)
        with ZipFile(target,'w') as z:
            for n in range(14):
                z.writestr(f'example-{n}.md','x')
        self.archive('import','--confirm',sha(target.read_bytes()),bad=True)
        self.assertFalse(self.p.exists())
        self.assertFalse((self.project/'escape.md').exists())


if __name__ == '__main__':
    unittest.main()
