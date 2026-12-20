"""Build deterministic archives from one reviewed source tree, without fetching anything."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / 'plugins' / 'write-skills'
SKILL = PLUGIN / 'skills' / 'write'
SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
VIDEO = ROOT/'plugins/write-video/skills/write-video'
UNITS = {
    'write-skills': ('write','write-article','write-photos','write-visuals','write-archive','write-publish'),
    'write-video': ('write-video',),
}
SYNC = {SKILL.parent/name/'references/common.md': SKILL/'references/common.md' for name in UNITS['write-skills'][1:]}
SYNC.update({VIDEO/name: SKILL/name for name in (
    'LICENSE', 'references/common.md', 'references/maintenance.md', 'assets/privacy-patterns.json',
    'scripts/lib/paths.mjs', 'scripts/lib/text.mjs', 'scripts/lib/services.mjs',
    'scripts/channels/audio.mjs', 'scripts/channels/audition.mjs',
    'scripts/maintenance/verify.mjs', 'scripts/maintenance/manage.mjs',
)})
MANIFEST = SKILL/'manifest.json'
VIDEO_MANIFEST = VIDEO/'manifest.json'
LIST = ROOT / 'tools/release-files.txt'
# Retain provenance for the two previously reviewed public illustrations only.
PROVENANCE = {
    'docs/project-tree.png': '104653bf7bffbaba5c8b3e31b86509699ed80a1029b3abb9ddf4e422ff2f78ee',
    'docs/workflow.png': '6bf98f803a60b74eabb8317bb1aa98262128b1ca1fdff47fcfd57fe998fa504d',
}
PRIVATE = re.compile(
    r'(?i)(?:(?<![.])(?:[a-z]:)?[\\/](?:Users|home)[\\/][^\\/\s.|\x60<>]|'
    r'\bwx[0-9a-f]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY|'
    r'[?&](?:signature|x-amz-signature|access_token)=[a-z0-9_%.-]{12,}|'
    r'^\s*(?:export\s+)?(?:WECHAT_ACCOUNT|WECHAT_APP_ID|WECHAT_APP_SECRET|DOUBAO_TTS_API_KEY)\s*=\s*\S|'
    r'\b(?:apikey|api_key|app_secret|accesskey|secret|WECHAT_APP_SECRET|DOUBAO_TTS_API_KEY)(?:\s*=\s*["\x27]?|["\x27]?\s*:\s*["\x27]?)(?!values\.(?:DOUBAO_TTS_API_KEY|WECHAT_APP_SECRET)\b)[\w/+=~.-]{18,}|'
    r'(?:password|access_key_id|refresh_token|token)["\x27]?\s*[:=]\s*["\x27]?[a-z0-9_/+=.-]{18,})'
)


def require(value, msg):
    if not value:
        raise SystemExit(msg)


def digest(b):
    return hashlib.sha256(b).hexdigest()


def regular(p):
    return not p.is_symlink() and p.is_file() and p.stat().st_nlink == 1


def check_png(key, data):
    error = '请复核图片及元数据 ' + key
    require(Path(key).parts[0] in {'docs', 'examples'} and data.startswith(b'\x89PNG\r\n\x1a\n'), error)
    offset = 8
    while offset + 12 <= len(data):
        size = int.from_bytes(data[offset:offset+4], 'big')
        tag = data[offset+4:offset+8]
        offset += size + 12
        require(offset <= len(data) and tag in {b'IHDR',b'IDAT',b'IEND',b'PLTE',b'tRNS',b'sRGB',b'gAMA',b'cHRM',b'pHYs',b'caBX'}, error)
        if tag == b'caBX':
            require(PROVENANCE.get(key)==digest(data), error)
        if tag == b'IEND':
            require(size == 0 and offset == len(data), error)
            return
    raise SystemExit(error)


def inventory(refresh):
    require(regular(LIST), '缺少发行文件列表')
    approved = LIST.read_text(encoding='utf-8').splitlines()
    require(approved == sorted(set(approved)), '请核对发行文件列表的顺序和重复项')
    actual = set()
    for folder, dirs, names in os.walk(ROOT):
        here = Path(folder)
        if here == ROOT:
            dirs[:] = [n for n in dirs if n not in {'.git', 'dist'}]
        for name in dirs:
            require(not (here/name).is_symlink(), '禁止发布链接目录')
        for name in names:
            p = here / name
            if name == '.DS_Store' and ROOT/'plugins' not in p.parents:
                continue
            key = p.relative_to(ROOT).as_posix()
            require(regular(p), '禁止发布链接或特殊文件 ' + key)
            actual.add(key)
    expected = set(approved)
    generated = {p.relative_to(ROOT).as_posix() for p in [*SYNC,MANIFEST,VIDEO_MANIFEST]}
    require(generated <= expected, '生成文件也须列入发行范围')
    if refresh:
        expected -= generated - actual
    require(actual == expected, '文件与发行范围不符，请核对 ' + ', '.join(sorted(actual ^ expected)))
    patterns = json.loads((SKILL/'assets/privacy-patterns.json').read_text(encoding='utf-8'))
    sensitive = re.compile(patterns['credentialValue'] + '|' + patterns['contact'], re.I)
    files = {}
    for key in sorted(actual):
        rel = Path(key)
        p = ROOT/rel
        require('.write' not in rel.parts and not rel.name.startswith(('.env', 'trust.json.')) and
                rel.name not in {'trust.json', 'profile.md'} and not key.endswith(('.env', '.local.json')),
                '发现私有设置 ' + key)
        data = p.read_bytes()
        if p.suffix != '.png':
            text = data.decode()
            for line, value in enumerate(text.splitlines(), 1):
                require(not PRIVATE.search(value) and not sensitive.search(value), f'{key} 第 {line} 行可能存在身份或凭据信息')
        else:
            check_png(key, data)
        files[key] = data
    return files


def check_links(files):
    for name, data in files.items():
        if not name.endswith('.md'):
            continue
        text = re.sub(r'```.*?```', '', data.decode(), flags=re.S)
        text = re.sub(r'`[^`]*`', '', text)
        for target in re.findall(r'(?:\]\(|<img\s+src=")([^)"]+)', text):
            if target.startswith(('https://', '#')):
                continue
            dest = (ROOT / name).parent / target.split('#')[0]
            resolved = dest.resolve()
            require(ROOT in resolved.parents and resolved.relative_to(ROOT).as_posix() in files,
                    f'{name} 的本地引用不存在 {target}')
            for unit in UNITS:
                base = ROOT/'plugins'/unit/'skills'
                if base in (ROOT/name).parents:
                    require(base in resolved.parents, '直装引用了另一安装单元 ' + name)


def archives(version, files):
    def collect(root, out):
        return {out+k[len(root):]:v for k,v in files.items() if k.startswith(root)}

    prefix = 'plugins/write-skills/'
    plugin = collect(prefix, 'write-skills/')
    direct = collect(prefix+'skills/', '')
    source = {'write-skills/' + k:v for k,v in files.items()}
    movie = collect('plugins/write-video/', 'write-video/')
    video_direct = collect('plugins/write-video/skills/', '')
    for package, folder in [(movie,'write-video/skills/write-video/'), (video_direct,'write-video/')]:
        package['README.md'] = (f'# write-video {version}\n\n'
            '这是可选的视频扩展。核对同版 SHA256SUMS 后，在空目录解压。'
            + ('把 `write-video/` 整个目录交给插件宿主安装。' if package is movie
               else '将 `write-video/` 放到客户端的 Skill 目录。')
            + '已有安装先按原方式核对版本、手改和未完成任务，备份后整体替换。'
            '安装和卸载只动扩展，保留项目、录音和制作工程。\n\n'
            f'[视频制作]({folder}SKILL.md) · [安装和升级]({folder}references/maintenance.md)\n').encode()
        check_links(package)
    # The same guide works offline, without copying the gallery into installations.
    readme = files['README.md'].decode()
    guide = re.sub(r'<!-- source-only -->.*?<!-- /source-only -->\n?', '', readme, flags=re.S)
    require('source-only' not in guide, '检查 README 中源码专属段落的起止标记')
    guide = guide.replace('# write-skills\n', f'# write-skills {version}\n', 1)
    for package, skill in [(direct, ''), (plugin, 'write-skills/skills/')]:
        note = ''
        action = '给当前项目安装 write-skills 的六个核心入口'
        if package is plugin:
            note = '本包适用于 Antigravity 等通用插件宿主，也可直装 Skill。Codex 本地插件请用同版 `*-source.zip`。\n\n'
            action = '安装核心套件。Antigravity 使用用户级插件，其他客户端优先在当前项目直装 Skill'
        intro = (f'## 快速安装\n\n{note}'
                 '只有 ZIP 时，先到下载该版本的发行页取 `SHA256SUMS`。在写作项目中，把这两个文件的本地路径发给助手，再说一句。\n\n'
                 f'> 请校验我提供的本地安装包与同版 SHA256SUMS，按包内 docs/install.md {action}。已有安装不要覆盖，最后告诉我怎么调用。\n\n'
                 '[查看本地安装说明](docs/install.md)\n')
        require(guide.count('## 快速安装\n')==1, 'README 快速安装标题不唯一')
        local = guide.replace('## 快速安装\n', intro, 1)
        local = re.sub(r'\n{3,}', '\n\n', local).rstrip() + '\n\n完整图文案例见同版源码包。\n'
        docs = {'README.md': local, 'docs/install.md': files['docs/install.md'].decode(),
                'docs/guide.md': files['docs/guide.md'].decode()}
        for name, text in docs.items():
            start = '](../' if name.startswith('docs/') else ']('
            package[name] = text.replace(start + prefix + 'skills/', start + skill).encode()
        check_links(package)

    def bundle(members):
        out = io.BytesIO()
        with ZipFile(out, 'w') as archive:
            for name, data in sorted(members.items()):
                header = ZipInfo(name)
                header.create_system = 3
                header.external_attr = 0o100644 << 16
                archive.writestr(header, data, compress_type=ZIP_DEFLATED)
        with ZipFile(io.BytesIO(out.getvalue())) as z:
            require(z.testzip() is None and {n:z.read(n) for n in z.namelist()} == members, '压缩后字节不同')
        return out.getvalue()

    output = ROOT/'dist'
    require(not output.is_symlink(), '输出目录不能是链接')
    output.mkdir(exist_ok=True)
    results = {}
    for name, members in [('write-skills-plugin',plugin),('write-skills-skill',direct),
                          ('write-skills-source',source),('write-video-plugin',movie),('write-video-skill',video_direct)]:
        unit, label = name.rsplit('-',1)
        results[f'{unit}-{version}-{label}.zip'] = bundle(members)
    results['manifest.json'] = MANIFEST.read_bytes()
    results['video-manifest.json'] = VIDEO_MANIFEST.read_bytes()
    results['SHA256SUMS'] = ''.join(f'{digest(v)}  {k}\n' for k,v in sorted(results.items())).encode()
    for name, data in results.items():
        dest = output/name
        require(not dest.is_symlink() and (not dest.exists() or regular(dest)), '输出文件异常')
        dest.write_bytes(data)
    print('已核对插件、Skill 和源码归档，见 dist/SHA256SUMS')


def write_generated(file, payload, files, refresh):
    key = file.relative_to(ROOT).as_posix()
    if refresh and files.get(key) != payload:
        require(file.resolve() == file and not file.is_symlink(), '生成位置异常 ' + key)
        file.parent.mkdir(parents=True,exist_ok=True)
        file.write_bytes(payload)
        files[key] = payload
    require(files.get(key) == payload, '生成文件或清单与源不一致，请先核对变更，再运行 --refresh ' + key)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--refresh', action='store_true', help='Synchronize shared files and regenerate both public manifests')
    parser.add_argument('--build', action='store_true', help='Create release archives in dist/')
    parser.add_argument('--tag', help='Expected release tag, such as v1.2.3')
    args = parser.parse_args()
    files = inventory(args.refresh)
    version = json.loads((PLUGIN/'plugin.json').read_text())['version']
    require(re.fullmatch(r'\d+\.\d+\.\d+(?:-rc\.\d+)?', version)
            and (not args.tag or args.tag == 'v' + version), '发行标签不一致')
    entries = {f'plugins/{unit}/skills/{name}/SKILL.md' for unit, group in UNITS.items() for name in group}
    require({p for p in files if Path(p).name == 'SKILL.md'} == entries, '请核对核心六入口和可选视频入口')
    index = json.loads((ROOT/'.agents/plugins/marketplace.json').read_text())['plugins']
    require(len(index) == len(UNITS) and {item['name'] for item in index} == set(UNITS) and
            all(item['source']=={'source':'local','path':'./plugins/'+item['name']} for item in index),
            '宿主索引与通用包不符')
    for dest, src in SYNC.items():
        write_generated(dest, files[src.relative_to(ROOT).as_posix()], files, args.refresh)
    for unit, group in UNITS.items():
        plugin = json.loads(files[f'plugins/{unit}/plugin.json'])
        require(set(plugin) == {'$schema','name','description','version'} and plugin['$schema'] == SCHEMA and
                plugin['name'] == unit and plugin['version']==version and isinstance(plugin['description'],str)
                and plugin['description'].strip(), '请核对通用插件清单 ' + unit)
        tree = {}
        for name in group:
            base = f'plugins/{unit}/skills/{name}/'
            entry = files[base+'SKILL.md'].decode()
            require(entry.startswith(f'---\nname: {name}\n') and f'  version: "{version}"\n' in entry.split('---')[1]
                    and 0 < len(re.search('^description: (.+)$',entry,re.M)[1]) <= 1024
                    and '](references/common.md)' in entry, '请核对入口、规则、说明和版本 ' + name)
            tree[name] = {k[len(base):]:digest(v) for k,v in sorted(files.items())
                          if k.startswith(base) and k != base+'manifest.json'}
        leader = group[0]
        root = ROOT/'plugins'/unit/'skills'/leader
        require((root/'LICENSE').read_bytes() == files['LICENSE'], '许可文件不一致')
        record = {'source':unit+'/skills/'+leader,'version':version,'files':tree.pop(leader)}
        if tree:
            record['siblings'] = tree
        payload = (json.dumps(record,ensure_ascii=False,indent=2) + '\n').encode()
        write_generated(root/'manifest.json',payload,files,args.refresh)
        print(f'{unit} {version} · {len(group)} 个入口 · 清单 {digest(payload)}')
    check_links(files)
    if args.build:
        archives(version, files)


if __name__ == '__main__':
    main()
