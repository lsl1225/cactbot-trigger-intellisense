Options.Triggers.push({
  zoneId: ZoneId.MatchAll,
  initData: () => ({ count: 0, phase: 'start', ready: false }),
  triggers: [
    {
      id: 'Demo Cast',
      type: 'StartsUsing',
      netRegex: { id: 'ABCD' },
      condition: (data, matches) => matches.target === data.me,
      delaySeconds: (_data, matches) => Number(matches.castTime) / 2,
      alertText: (data, matches, output) =>
        output.warn({ who: data.party.member(matches.target) }),
      run: (data) => { data.count++; },
      outputStrings: {
        warn: { en: 'Move, ${who}', cn: '${who} 快躲开' },
      },
    },
    {
      id: 'Demo Effect',
      type: 'GainsEffect',
      netRegex: { effectId: 'ABC' },
      condition: Conditions.targetIsYou(),
      durationSeconds: (_data, m) => Number(m.duration),
      infoText: (_data, m) => m.effect,
    },
  ],
});
