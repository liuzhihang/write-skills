"""Check the shipped installation units offline. Never use local client configuration."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT/'plugins/write-skills/plugin.json').read_text())['version']
CORE = {'write','write-article','write-photos','write-visuals','write-archive','write-publish'}


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def snapshot(folder):
    return {p.relative_to(folder).as_posix(): digest(p) for p in folder.rglob('*') if p.is_file()}


class Units(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.direct = self.base/'direct'
        self.work = self.base/'my notes'
        self.dest = self.work/'.agents/skills'
        self.backup = self.base/'unscanned'
        self.backup.mkdir()
        self.work.mkdir()
        for unit in ('write-skills','write-video'):
            for layout in ('skill','plugin'):
                with ZipFile(ROOT/'dist'/f'{unit}-{VERSION}-{layout}.zip') as z:
                    dest = self.base/unit/layout
                    z.extractall(dest)
                if layout == 'skill':
                    for item in (CORE if unit=='write-skills' else {'write-video'}):
                        shutil.copytree(dest/item,self.direct/item)
        self.tools = self.direct/'write/scripts/maintenance'
        self.user = self.work/'.write'
        self.user.mkdir()
        (self.user/'profile.md').write_text('标题不用问句。')
        self.initial = snapshot(self.user)

    def run_node(self, script, *args, ok=True):
        r = subprocess.run(['node',script,*args],cwd=self.work, capture_output=True,text=True,
            env={'HOME':str(self.base),'PATH':os.environ['PATH'],'LANG':'en_US.UTF-8'},timeout=30)
        if not ok:
            self.assertNotEqual(0,r.returncode)
            return
        self.assertEqual(r.returncode,0,r.stderr)
        return json.loads(r.stdout)

    def manage(self, action='install', unit='write', source=None, old=None, apply=True, ok=True, extra=()):
        args = [action,'--skills-dir',self.dest,'--unit',unit]
        if action!='uninstall':
            src = source or self.direct/unit
            args += ['--from',src,'--from-sha256', digest(src/'manifest.json')]
        if old:
            args += ['--current-sha256',old,'--backup-parent',self.backup]
        if apply:
            args += ['--apply']
        return self.run_node(self.tools/'manage.mjs',*args,*extra,ok=ok)

    def test_same_source_and_rules(self):
        common = (self.direct/'write/references/common.md').read_bytes()
        for name in sorted(CORE|{'write-video'}):
            unit = 'write-video' if name=='write-video' else 'write-skills'
            p = self.base/unit/'plugin'/unit/'skills'/name
            self.assertEqual(snapshot(self.direct/name),snapshot(p))
            self.assertEqual(snapshot(ROOT/'plugins'/unit/'skills'/name),snapshot(p))
            self.assertEqual((p/'references/common.md').read_bytes(), common)
            self.assertNotIn(r'\n\n', (p/'SKILL.md').read_text())
        for name in ('write','write-video'):
            unit = 'write-video' if name=='write-video' else 'write-skills'
            manifest = 'video-manifest.json' if name=='write-video' else 'manifest.json'
            sha = digest(ROOT/'dist'/manifest)
            p = self.base/unit/'plugin'/unit/'skills'/name
            r = self.run_node(p/'scripts/maintenance/verify.mjs','--skill-root',p,'--manifest-sha256',sha)
            self.assertEqual(set(r['entries']),{name} if name=='write-video' else CORE)

    def test_preview_independent_install_and_removal(self):
        self.assertEqual(self.manage(apply=False)['status'],'preview')
        self.assertFalse(self.dest.exists())
        video = 'write-video'
        vhash = digest(self.direct/video/'manifest.json')
        self.manage(unit=video)
        self.assertEqual(snapshot(self.dest),snapshot(self.base/video/'plugin'/video/'skills'))
        self.manage()
        self.assertEqual(snapshot(self.dest),snapshot(self.direct))
        self.assertEqual(self.manage(unit=video,old=vhash)['status'],'unchanged')
        self.assertEqual(list(self.backup.iterdir()),[])
        removal = self.manage('uninstall',unit=video,old=vhash)
        self.assertEqual(snapshot(Path(removal['backup'])/video),snapshot(self.direct/video))
        self.assertEqual({f.name for f in self.dest.iterdir()},CORE)
        self.assertEqual(snapshot(self.user),self.initial)
        self.assertTrue(self.run_node(self.dest/'write/scripts/maintenance/verify.mjs')['ok'])

    def test_single_entry_upgrade_and_explicit_rollback(self):
        old = self.base/'previous/write'
        old.mkdir(parents=True)
        (old/'SKILL.md').write_text('---\nname: write\nmetadata:\n  version: "0.3.0-rc.1"\n---\n')
        (old/'manifest.json').write_text(json.dumps(dict(source='write-skills/skills/write',version='0.3.0-rc.1',
            files={'SKILL.md':digest(old/'SKILL.md')})))
        oldhash = digest(old/'manifest.json')
        newhash = digest(self.direct/'write/manifest.json')
        self.manage(source=old)
        other = self.dest/'unrelated'
        other.mkdir()
        collision = self.dest/'write-archive'
        collision.mkdir()
        (collision/'mine.md').write_text('我的旧记录')
        before = snapshot(self.dest)
        self.manage('upgrade',old=oldhash,ok=False)
        self.assertEqual(snapshot(self.dest),before)
        collision.rename(self.base/'private')
        out = self.manage('upgrade',old=oldhash)
        self.assertEqual(snapshot(Path(out['backup'])/'write'),snapshot(old))
        self.assertEqual({f.name for f in self.dest.iterdir()},CORE|{'unrelated'})
        self.manage('upgrade',source=old,old=newhash,ok=False)
        self.manage('rollback',source=old,old=newhash)
        self.assertEqual(snapshot(self.dest/'write'),snapshot(old))
        self.assertEqual({f.name for f in self.dest.iterdir()},{'write','unrelated'})
        self.assertEqual(snapshot(self.user),self.initial)

    def test_failure_restores_the_unit_or_preserves_evidence(self):
        self.manage()
        old = snapshot(self.dest)
        future = self.base/'future'
        shutil.copytree(self.direct,future)
        manifest = future/'write/manifest.json'
        record = json.loads(manifest.read_text())
        record['version'] = '9.0.0'
        for name in CORE:
            skill = future/name/'SKILL.md'
            skill.write_text(skill.read_text().replace(VERSION,'9.0.0'))
            files = record['files'] if name=='write' else record['siblings'][name]
            files['SKILL.md'] = digest(skill)
        manifest.write_text(json.dumps(record))
        # Simulate an I/O failure after the first new directory has gone live.
        injection = self.base/'rename-error.mjs'
        injection.write_text("""import fs from 'node:fs';
const move = fs.renameSync;
fs.renameSync = (a,b) => {
  if ((a.includes('-stage-') && a.endsWith('write-article')) ||
      (process.env.BREAK_RESTORE && a.includes('unscanned'))) throw Error('simulated');
  return move(a,b);
};""")
        for broken in ('','yes'):
            r = subprocess.run(['node','--import',injection,self.tools/'manage.mjs','upgrade',
                     '--skills-dir',self.dest,'--unit','write','--from',future/'write',
                     '--from-sha256',digest(manifest),'--current-sha256',old['write/manifest.json'],
                     '--backup-parent',self.backup,'--apply'],cwd=self.work,capture_output=True,
                     env={'PATH':os.environ['PATH'],'HOME':str(self.base),'BREAK_RESTORE':broken},timeout=30)
            self.assertNotEqual(r.returncode,0)
            self.assertEqual(snapshot(self.user),self.initial)
            self.assertEqual((self.dest.parent/'.write-install.lock').exists(),bool(broken))
            self.assertEqual(bool(list(self.dest.parent.glob('.write-stage-*'))),bool(broken))
            saved = list(self.backup.iterdir())
            if broken:
                self.assertEqual(len(saved),1)
                self.assertEqual(snapshot(saved[0]),old)
            else:
                self.assertEqual(saved,[])
                self.assertEqual(snapshot(self.dest),old)

    def test_reject_parent_alias_and_wrong_case(self):
        self.manage()
        alias = self.base/'alias'
        alias.symlink_to(self.dest,target_is_directory=True)
        self.run_node(self.tools/'verify.mjs','--skill-root',alias/'write',ok=False)
        sibling = self.dest/'write-article'
        sibling.rename(self.dest/'Write-Article')
        self.run_node(self.tools/'verify.mjs','--skill-root',self.dest/'write',ok=False)
        self.manage('uninstall',old=digest(self.direct/'write/manifest.json'),ok=False)
        self.assertTrue((self.dest/'Write-Article/SKILL.md').is_file())

    def test_reject_partial_edits_links_and_bad_arguments(self):
        self.manage()
        trust = digest(self.direct/'write/manifest.json')
        self.manage('uninstall',old='0'*64,ok=False)
        self.manage('uninstall',old=trust,ok=False,extra=['--unit','write'])
        self.assertEqual(snapshot(self.dest/'write'),snapshot(self.direct/'write'))
        for name in CORE:
            self.run_node(self.direct/'write/scripts/preferences.mjs','profile','--project-root',self.dest/name,
                          '--revision','new','--rule','单条规则','--save',ok=False)
        target = self.dest/'write-photos'
        text = target/'SKILL.md'
        text.write_text('改过了')
        self.manage('uninstall',old=trust,ok=False)
        self.assertEqual(text.read_text(),'改过了')
        target.rename(self.base/'outside')
        self.manage('uninstall',old=trust,ok=False)
        target.symlink_to(self.base/'outside',target_is_directory=True)
        self.manage('uninstall',old=trust,ok=False)
        self.assertEqual(snapshot(self.user),self.initial)
        self.assertEqual(list(self.backup.iterdir()),[])


if __name__=='__main__':
    unittest.main()
