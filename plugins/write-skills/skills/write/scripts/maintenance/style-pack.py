"""Inspect, export or import a small data-only style archive. No network."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tempfile
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

SKILL = Path(__file__).resolve().parents[2]
INSTALL = SKILL.parents[1] if (SKILL.parents[1] / 'plugin.json').is_file() else SKILL
MAX_MEMBER = 256 * 1024
MAX_TOTAL = 1024 * 1024
MAX_INPUT = 2 * MAX_TOTAL
NAMES = {'writing': 'writing.md', 'visual': 'visual.md', 'articleTheme': 'articleTheme.json'}
ALLOWED = {'style.json', *NAMES.values(), *(f'example-{i}.md' for i in range(1, 9))}
SLUG = r'[a-z][a-z0-9-]{0,63}'
PATTERNS = json.loads((SKILL / 'assets/privacy-patterns.json').read_text(encoding='utf-8'))
SENSITIVE = re.compile(
    r'(?i)(?:https?://|file:|(?:/Users/|/home/|[a-z]:\\)|'
    + PATTERNS['contact'] + '|' + PATTERNS['assignment'] + '|' + PATTERNS['credentialValue'] +
    r'|BEGIN [A-Z ]*PRIVATE KEY|wx[0-9a-f]{16}\b'
    r'|<\s*/?\s*[a-z][^>]*>|<!--|//|!\[|\]\(|\]\s*:|\{\{|\$\{|<%|```|^#!)'
)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


SKILLS = {'write', 'write-article', 'write-photos', 'write-visuals', 'write-archive', 'write-publish', 'write-video'}


def installed(p):
    return p.is_dir() and (p.samefile(INSTALL) or
        ((p/'SKILL.md').is_file() and (p.name.lower() in SKILLS or (p/'manifest.json').is_file())) or
        ((p/'plugin.json').is_file() and any((p/'skills'/name/'SKILL.md').is_file() for name in ('write', 'write-video'))))


def local(root, rel):
    check(isinstance(rel, str) and rel and not PurePosixPath(rel).is_absolute()
          and not re.search(r'[\\:\x00-\x1f]', rel) and '..' not in rel.split('/'), '路径必须在指定目录内。')
    cursor = root
    for part in PurePosixPath(rel).parts:
        cursor /= part
        check(not cursor.is_symlink(), '拒绝链接。')
        if cursor.exists() and not cursor.is_dir():
            check(cursor.is_file() and cursor.stat().st_nlink == 1, '需要独立普通文件。')
    target = cursor.resolve()
    # Path.resolve() can retain an alias on a case-insensitive volume.
    check(target != root and root in target.parents and
          not any(installed(p) for p in (target, *target.parents)),
          '禁止越界或访问安装目录。')
    return target


def read(file, limit):
    check(file.is_file() and file.stat().st_size <= limit, '输入不存在或过大。')
    with file.open('rb') as stream:
        data = stream.read(limit + 1)
    check(len(data) <= limit, '超过读取上限。')
    return data


def unique(items):
    result = dict(items)
    check(len(items) == len(result), 'JSON 字段重复。')
    return result


def load(data):
    return json.loads(data.decode('utf-8'), object_pairs_hook=unique)


def record(name, files):
    return {'file': name, 'sha256': digest(files[name])}


def validate(files):
    check('style.json' in files and len(files) <= len(ALLOWED) and set(files) <= ALLOWED, '存在未允许的文件。')
    check(sum(map(len, files.values())) <= MAX_TOTAL, '文件总量过大。')
    for name, data in files.items():
        text = data.decode('utf-8')
        check(0 < len(data) <= MAX_MEMBER and text.strip() and not SENSITIVE.search(text)
              and not re.search(r'[\0-\x08\x0b\x0c\x0e-\x1f]', text), '检测到可执行内容、隐私线索或格式异常，已停止。')
    meta = load(files['style.json'])
    check(isinstance(meta, dict) and set(meta) <= {'name', 'version', 'license', 'components', 'examples'}
          and all(isinstance(meta.get(k), str) for k in ('name', 'version', 'license'))
          and re.fullmatch(SLUG, meta['name']) and re.fullmatch(r'[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}', meta['version'])
          and re.fullmatch(r'[A-Za-z0-9.+() -]{1,80}', meta['license']) and meta['license'].strip(), '名称、版本或许可无效。')
    components = meta.get('components')
    examples = meta.get('examples', [])
    check(isinstance(components, dict) and components and set(components) <= set(NAMES)
          and isinstance(examples, list) and len(examples) <= 8, '组件列表无效。')
    expected = [(NAMES[k], v) for k, v in components.items()]
    expected.extend((f'example-{i}.md', value) for i, value in enumerate(examples, 1))
    check(set(files) == {'style.json', *(name for name, _ in expected)}, '清单与文件不一致。')
    for name, entry in expected:
        check(entry == record(name, files), '风格包散列或路径不符。')
    if 'articleTheme' in components:
        # Reject duplicate keys, then use the renderer's exact schema and CSS grammar.
        theme = load(files['articleTheme.json'])
        check(not SENSITIVE.search(json.dumps(theme, ensure_ascii=False)), '主题中有隐私线索。')
        try:
            run = subprocess.run(['node', str(SKILL / 'scripts/preview/validate-theme.mjs')],
                                 input=files['articleTheme.json'], capture_output=True, timeout=10)
        except (FileNotFoundError, subprocess.TimeoutExpired):
            raise ValueError('主题分享需要本机 Node.js 22 或更高版本完成字段校验。') from None
        check(run.returncode == 0, '排版主题字段不合规。')
    # Check decoded JSON values too. Escaped path fragments must not bypass preflight.
    check(not SENSITIVE.search(json.dumps(meta, ensure_ascii=False)), '清单中有隐私线索。')
    return meta


def unpack(blob):
    with ZipFile(io.BytesIO(blob)) as archive:
        infos = archive.infolist()
        check(len(infos) <= len(ALLOWED) and sum(x.file_size for x in infos) <= MAX_TOTAL, '压缩包超出上限。')
        files, remaining = {}, MAX_TOTAL
        for info in infos:
            name = info.filename
            mode = info.external_attr >> 16
            check(name in ALLOWED and name == info.orig_filename and name not in files and not info.is_dir()
                  and stat.S_IFMT(mode) in (0, stat.S_IFREG) and not mode & 0o111 and not info.flag_bits & 1
                  and info.compress_type in (ZIP_STORED, ZIP_DEFLATED) and info.file_size <= MAX_MEMBER,
                  '压缩包含重复、越界、链接、可执行或不支持的文件。')
            with archive.open(info) as stream:
                data = stream.read(min(MAX_MEMBER, remaining) + 1)
                check(len(data) == info.file_size and len(data) <= remaining and not stream.read(1), '解压总量异常。')
            remaining -= len(data)
            files[name] = data
        return files


def build(options, styles):
    check(len(options.example) <= 8, '最多选择八份示例。')
    files = {}
    meta = dict(name=options.name, version=options.version, license=options.license, components={}, examples=[])
    def add(source, name):
        check(Path(source).suffix == Path(name).suffix and Path(source).name.lower() != 'profile.md', '组件类型无效。')
        files[name] = read(local(styles, source), MAX_MEMBER)
        return record(name, files)
    for key, name in NAMES.items():
        source = getattr(options, key)
        if source:
            meta['components'][key] = add(source, name)
    for i, example in enumerate(options.example, 1):
        meta['examples'].append(add(example, f'example-{i}.md'))
    files['style.json'] = (json.dumps(meta, indent=2, ensure_ascii=False) + '\n').encode()
    validate(files)
    blob = io.BytesIO()
    with ZipFile(blob, 'w') as archive:
        for name, data in sorted(files.items()):
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    return blob.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['import', 'export'])
    parser.add_argument('--project-root', required=True, type=Path)
    parser.add_argument('--scope', choices=['project', 'user'], default='project')
    parser.add_argument('--archive', required=True)
    parser.add_argument('--confirm', help='SHA-256 from a reviewed dry run')
    for flag in ('name', 'version', 'license', 'writing', 'visual'):
        parser.add_argument('--' + flag)
    parser.add_argument('--theme', dest='articleTheme')
    parser.add_argument('--example', action='append', default=[])
    args = parser.parse_args()
    check(args.project_root.is_absolute() and args.project_root.is_dir() and not args.project_root.is_symlink(),
          '请指定项目的绝对路径。')
    root = args.project_root.resolve()
    styles = local(root, '.write/styles') if args.scope == 'project' else local(Path.home().resolve(), '.config/write-skills/styles')
    check(args.archive.endswith('.zip') and all(not part.startswith('.') for part in Path(args.archive).parts),
          '请指定项目内非隐藏目录下的 ZIP。')
    file = local(root, args.archive)
    blob = read(file, MAX_INPUT) if args.action == 'import' else build(args, styles)
    files = unpack(blob)
    meta = validate(files)
    ident = meta['name'] + '@' + meta['version']
    target = local(styles, ident)
    report = {'id': ident, 'license': meta['license'], 'scope': args.scope, 'archive': args.archive,
              'files': sorted(files), 'sha256': digest(blob), 'status': 'preview',
              'preview': {k: v.decode()[:320] for k, v in files.items() if k != 'style.json'}}
    if args.action == 'import' and target.exists():
        check(target.is_dir() and {p.name for p in target.iterdir()} == set(files)
              and all(read(local(target, k), MAX_MEMBER) == data for k, data in files.items()),
              '同名同版本内容冲突，未覆盖。')
        report['status'] = 'unchanged'
    if args.confirm:
        check(args.confirm == report['sha256'], '内容已变化，请重新核对。')
        if args.action == 'export':
            file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with file.open('xb') as stream:
                stream.write(blob)
            report['status'] = 'exported'
        elif report['status'] != 'unchanged':
            styles.mkdir(mode=0o700, parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=styles) as folder:
                dest = Path(folder) / ident
                dest.mkdir()
                for name, data in files.items():
                    (dest / name).write_bytes(data)
                check(not target.exists(), '目标已存在，请重新检查。')
                dest.rename(target)
            report['status'] = 'imported'
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, BadZipFile, RuntimeError, RecursionError, EOFError) as error:
        safe = str(error) if type(error) is ValueError else '文件不可用或压缩包格式异常。'
        sys.exit(safe)
