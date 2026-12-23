(async () => {
  const j = await fetch('/api/v1/studies?size=5&modality=CT&q=ROE').then(r => r.json());
  const s = j.content.find(x => x.description === 'CHEST') ?? j.content[0];
  await window.desktop.openViewer({ studyIds: [s.id], mode: 'normal' });
  return JSON.stringify({ id: s.id, d: s.description, n: j.content.length });
})()
