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
MANIFEST = SKILL / 'manifest.json'
LIST = ROOT / 'tools/release-files.txt'
PRIVATE = re.compile(
    r'(?i)(?:/(?:Users|home)/[^\\\s./|][^/\s]*/|[a-z]:\\Users\\[^\\]+\\|'
    r'\bwx[0-9a-f]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY|'
    r'[?&](?:signature|x-amz-signature|access_token)=[a-z0-9_%.-]{12,}|'
    r'^\s*(?:export\s+)?(?:WECHAT_ACCOUNT|WECHAT_APP_ID|WECHAT_APP_SECRET|DOUBAO_TTS_API_KEY)\s*=\s*\S|'
    r'(?:apikey|api_key|app_secret|accesskey|secret)(?:\s*=\s*["\x27]?|["\x27]?\s*:\s*["\x27])[\w/+=~.-]{18,}|'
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
        require(offset <= len(data) and tag not in {b'eXIf', b'iTXt', b'tEXt', b'zTXt'}, error)
        if tag == b'caBX':
            print('图片含内容来源记录，发行前请人工核对身份和分发范围', key)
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
            if name == '.DS_Store' and PLUGIN not in p.parents:
                continue
            key = p.relative_to(ROOT).as_posix()
            require(regular(p), '禁止发布链接或特殊文件 ' + key)
            actual.add(key)
    expected = set(approved)
    if refresh and not MANIFEST.exists():
        expected.discard(MANIFEST.relative_to(ROOT).as_posix())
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
            if SKILL in (ROOT/name).parents:
                require(SKILL in resolved.parents, '直装缺少文件 ' + name)


def archives(version, files):
    prefix = PLUGIN.relative_to(ROOT).as_posix() + '/'
    plugin = {'write-skills/' + k[len(prefix):]: v for k,v in files.items() if k.startswith(prefix)}
    direct = {k[len('write-skills/skills/'):]: v for k,v in plugin.items() if k.startswith('write-skills/skills/write/')}
    source = {'write-skills/' + k:v for k,v in files.items()}
    # The same guide works offline, without copying the gallery into installations.
    readme = files['README.md'].decode()
    guide = re.sub(r'<!-- source-only -->.*?<!-- /source-only -->\n?', '', readme, flags=re.S)
    require('source-only' not in guide, '检查 README 中源码专属段落的起止标记')
    guide = guide.replace('# write-skills\n', f'# write-skills {version}\n', 1)
    for package, skill in [(direct, 'write/'), (plugin, 'write-skills/skills/write/')]:
        note = ''
        action = '给当前项目安装 write'
        if package is plugin:
            note = '本包适用于 Antigravity 等通用插件宿主，也可直装 Skill。Codex 本地插件请用同版 `*-source.zip`。\n\n'
            action = '安装 write。Antigravity 使用用户级插件，其他客户端优先在当前项目直装 Skill'
        intro = (f'## 快速安装\n\n{note}'
                 '只有 ZIP 时，先到下载该版本的发行页取 `SHA256SUMS`。在写作项目中，把这两个文件的本地路径发给助手，再说一句。\n\n'
                 f'> 请校验我提供的本地安装包与同版 SHA256SUMS，按包内 docs/install.md {action}。已有安装不要覆盖，最后告诉我怎么调用。\n\n'
                 '[查看本地安装说明](docs/install.md)\n')
        local = guide.replace('## 快速安装\n', intro, 1)
        local = re.sub(r'\n{3,}', '\n\n', local).rstrip() + '\n\n完整图文案例见同版源码包。\n'
        docs = {'README.md': local, 'docs/install.md': files['docs/install.md'].decode(),
                'docs/guide.md': files['docs/guide.md'].decode()}
        for name, text in docs.items():
            start = '](../' if name.startswith('docs/') else ']('
            package[name] = text.replace(start + prefix + 'skills/write/', start + skill).encode()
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
    for label, members in [('plugin',plugin),('skill',direct),('source',source)]:
        payload = bundle(members)
        results[f'write-skills-{version}-{label}.zip'] = payload
    results['manifest.json'] = MANIFEST.read_bytes()
    results['SHA256SUMS'] = ''.join(f'{digest(v)}  {k}\n' for k,v in sorted(results.items())).encode()
    for name, data in results.items():
        dest = output/name
        require(not dest.is_symlink() and (not dest.exists() or regular(dest)), '输出文件异常')
        dest.write_bytes(data)
    print('已核对插件、Skill 和源码归档，见 dist/SHA256SUMS')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--refresh', action='store_true', help='Regenerate the public manifest before tagging')
    parser.add_argument('--build', action='store_true', help='Create release archives in dist/')
    parser.add_argument('--tag', help='Expected release tag, such as v1.2.3')
    args = parser.parse_args()
    files = inventory(args.refresh)
    check_links(files)
    plugin = json.loads((PLUGIN/'plugin.json').read_text())
    require(set(plugin) == {'$schema','name','description','version'} and plugin['$schema'] == SCHEMA and
            plugin['name'] == 'write-skills' and isinstance(plugin['description'],str) and plugin['description'].strip(),
            '请核对首版通用插件清单')
    version = plugin['version']
    require(re.fullmatch(r'\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?', version)
            and (not args.tag or args.tag == 'v' + version), '发行标签不一致')
    entry = (SKILL/'SKILL.md').read_text()
    require([p for p in files if p.endswith('/SKILL.md')] == [str(SKILL.relative_to(ROOT)/'SKILL.md')], '只允许一个写作入口')
    require(entry.startswith('---\nname: write\n') and f'  version: "{version}"\n' in entry.split('---')[1]
            and len(re.search('^description: (.+)$',entry,re.M)[1]) <= 1024, '请核对入口、说明和版本')
    require((ROOT/'LICENSE').read_bytes() == (SKILL/'LICENSE').read_bytes(), '许可文件不一致')
    index = json.loads((ROOT/'.agents/plugins/marketplace.json').read_text())['plugins']
    require(len(index)==1 and index[0]['name']==plugin['name'] and
            index[0]['source']=={'source':'local','path':'./plugins/write-skills'}, '宿主索引与通用包不符')
    base = SKILL.relative_to(ROOT).as_posix() + '/'
    items = {k[len(base):]:digest(v) for k,v in files.items() if k.startswith(base) and ROOT/k != MANIFEST}
    payload = (json.dumps({'source':'write-skills/skills/write','version':version,'files':items},
                          ensure_ascii=False, indent=2) + '\n').encode()
    if args.refresh:
        MANIFEST.write_bytes(payload)
        files[MANIFEST.relative_to(ROOT).as_posix()] = payload
    require(MANIFEST.read_bytes() == payload, '清单与实际文件不符。发行前请核对变更并执行 --refresh。')
    print(f'write {version} · {len(items)} 个内容文件 · 清单 {digest(payload)}')
    if args.build:
        archives(version, files)


if __name__ == '__main__':
    main()
