const ranks = new Map([['待确认', 0], ['未发', 1], ['草稿', 2], ['已发', 3], ['不发', 3]]);

export function isChannelState(value) {
  return ranks.has(value);
}

export function canAdvanceChannel(before, after) {
  return isChannelState(after) && (before === undefined || before === after ||
    ranks.get(before) < ranks.get(after));
}
