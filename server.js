const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data', 'family.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function readData() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function nextId(members) {
  const maxId = members.reduce((m, x) => Math.max(m, parseInt(x.id, 10) || 0), 0);
  return String(maxId + 1);
}

app.get('/api/members', (req, res) => {
  res.json(readData().members);
});

app.put('/api/members', (req, res) => {
  if (!Array.isArray(req.body.members)) {
    return res.status(400).json({ error: 'members must be an array' });
  }
  writeData({ members: req.body.members });
  res.json({ ok: true });
});

app.get('/api/members/:id', (req, res) => {
  const member = readData().members.find(m => m.id === req.params.id);
  if (!member) return res.status(404).json({ error: 'Not found' });
  res.json(member);
});

app.post('/api/members', (req, res) => {
  const data = readData();
  const member = {
    id: nextId(data.members),
    name: req.body.name || '',
    gender: req.body.gender || 'unknown',
    birthYear: req.body.birthYear ?? null,
    deathYear: req.body.deathYear ?? null,
    generation: req.body.generation ?? null,
    fatherId: req.body.fatherId || null,
    motherId: req.body.motherId || null,
    spouseIds: req.body.spouseIds || [],
    notes: req.body.notes || '',
    x: req.body.x ?? null,
    y: req.body.y ?? null
  };
  data.members.push(member);
  writeData(data);
  res.status(201).json(member);
});

app.put('/api/members/:id', (req, res) => {
  const data = readData();
  const idx = data.members.findIndex(m => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  data.members[idx] = { ...data.members[idx], ...req.body, id: req.params.id };
  writeData(data);
  res.json(data.members[idx]);
});

app.delete('/api/members/:id', (req, res) => {
  const data = readData();
  const idx = data.members.findIndex(m => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  const removed = data.members.splice(idx, 1)[0];
  for (const m of data.members) {
    if (m.fatherId === removed.id) m.fatherId = null;
    if (m.motherId === removed.id) m.motherId = null;
    m.spouseIds = (m.spouseIds || []).filter(s => s !== removed.id);
  }
  writeData(data);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`族谱 server running at http://localhost:${PORT}`);
});
