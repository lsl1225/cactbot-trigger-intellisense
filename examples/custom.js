Options.Triggers.push({
  zoneId: ZoneId.MatchAll,
  triggers: [
    {
      id: 'Custom group',
      type: 'StartsUsing',
      netRegex: { id: '(?<custom>ABCD)' },
      infoText: (_data, m) => m.custom,
    },
    {
      id: 'Manual capture',
      type: 'StartsUsing',
      netRegex: { id: '(?<custom>ABCD)', capture: false },
      infoText: (_data, matches) => matches.custom,
    },
    {
      id: 'External text',
      type: 'StartsUsing',
      netRegex: { id: 'ABCD' },
      outputStrings: { known: { en: 'Known' } },
      alertText: (_data, _matches, output) => output.extra(),
    },
  ],
});
