import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audition } from '../plugins/write-skills/skills/write/scripts/channels/audition.mjs';
import { decode, preflight } from '../plugins/write-skills/skills/write/scripts/channels/audio.mjs';
import { runTool } from '../plugins/write-skills/skills/write/scripts/lib/services.mjs';

test('只读交接绑定原稿、整批录音和双设备评分，普通选音不能代替评分', async t => {
  try { preflight(); } catch { return t.skip('本机缺少 ffmpeg 或 ffprobe'); }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'audition-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error(); });
  const save = (file, bytes) => fs.writeFileSync(path.join(root, file), bytes);
  const displayText = '第一次打开时，先选择文件。';
  save('script.md', '# 操作\n' + displayText);
  const candidates = [310, 430].map(frequency => {
    const file = frequency + '.mp3';
    const mp3 = runTool('ffmpeg', ['-v','error','-f','lavfi','-i',
      'sine=frequency=' + frequency + ':duration=20','-f','mp3','pipe:1']);
    assert.equal(mp3.status, 0);
    save(file, mp3.stdout);
    return { provider: 'human', model: 'recording', speaker: 'take' + frequency, settings: 'mono', file };
  });
  const run = (action, args = {}) => audition({ 'project-root': root, spec: 'spec.json', action, ...args });
  for (const reviewed of [false, true]) {
    save('spec.json', JSON.stringify({ schemaVersion: 1, mode: 'import', id: 'take-' + reviewed,
      script:'script.md', displayText, ttsText: displayText, seconds: 20, candidates }));
    const { textHash, scriptHash } = await run('estimate');
    const { planHash: plan } = await run('plan', { 'text-hash': textHash });
    const { resultsHash } = await run('import', { plan, 'text-hash': textHash });
    const rows = ['A','B'].flatMap(label => ['phone-speaker','headphones'].map(device =>
      ({ label, device, scores: [4,5,5,4,4], criticalTermErrors: 0, negativeFlags: [] })));
    save('review.json', JSON.stringify({ resultsHash, rows }));
    const result = await run('select', { plan, winner: 'B', 'rights-confirmed': true,
      ...(reviewed ? { review: 'review.json' } : {}) });
    const args = { plan, 'reviewed-lock': result.lockHash };
    assert.deepEqual(await run('verify', { plan }), result);
    await assert.rejects(run('import', args), /只支持离线复验/);
    if (!reviewed) {
      await assert.rejects(run('verify', args), /双设备评分锁/);
      continue;
    }
    await assert.rejects(run('verify', { ...args, 'reviewed-lock': '0'.repeat(64) }), /双设备评分锁/);
    const proof = await run('verify', args);
    assert.equal(proof.scriptHash, scriptHash);
    assert.equal(proof.winner, 'B');
    assert.deepEqual(proof.rows, rows);
    assert.deepEqual(proof.recordings.map(r => r.origin.speaker), candidates.map(c => c.speaker));
    assert.ok(proof.recordings.every(r => r.rawHash && r.wavHash && r.requestId === null));
    assert.ok(!JSON.stringify(proof).includes('310.mp3'));
    save(path.dirname(result.file) + '/blind/A.wav', 'drift');
    await assert.rejects(run('verify', args), /音频/);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('奇数采样的 PCM24 试听副本按 RIFF 补齐，不改变音频样本数', t => {
  try { preflight(); } catch { return t.skip('本机缺少 ffmpeg 或 ffprobe'); }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-sample-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'odd.wav');
  const tone = runTool('ffmpeg', ['-v','error','-f','lavfi','-i','sine=frequency=320:sample_rate=48000',
    '-af','atrim=end_sample=960001',file]);
  assert.equal(tone.status, 0);
  const { wav, seconds } = decode(fs.readFileSync(file), 'wav', false);
  assert.equal(seconds, 960001 / 48000);
  assert.equal(wav.readUInt32LE(40), 960001 * 3);
  assert.equal(wav.length, 44 + 960001 * 3 + 1);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.at(-1), 0);
});
