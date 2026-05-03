// ---------- State ----------
let members = [];
let cy = null;
let menuTargetId = null;
const collapsed = new Set(JSON.parse(localStorage.getItem('zupu.collapsed') || '[]'));

function saveCollapsed() {
  localStorage.setItem('zupu.collapsed', JSON.stringify([...collapsed]));
}

function getDescendants(id) {
  const out = new Set();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const m of members) {
      if ((m.fatherId === cur || m.motherId === cur) && !out.has(m.id)) {
        out.add(m.id);
        stack.push(m.id);
      }
    }
  }
  return out;
}

function hiddenByCollapse() {
  // A node is hidden if it is a descendant of any collapsed node
  const hidden = new Set();
  for (const cId of collapsed) {
    if (!members.some(m => m.id === cId)) continue;
    for (const d of getDescendants(cId)) hidden.add(d);
  }
  return hidden;
}

function applyVisibility() {
  if (!cy) return;
  const hidden = hiddenByCollapse();
  cy.batch(() => {
    cy.nodes().forEach(n => {
      if (hidden.has(n.id())) n.style('display', 'none');
      else n.style('display', 'element');
    });
    cy.edges().forEach(e => {
      const s = e.source().id(), t = e.target().id();
      if (hidden.has(s) || hidden.has(t)) e.style('display', 'none');
      else e.style('display', 'element');
    });
    // Mark collapsed roots visually
    cy.nodes().forEach(n => {
      const m = members.find(x => x.id === n.id());
      if (!m) return;
      const hasChildren = members.some(c => c.fatherId === m.id || c.motherId === m.id);
      const isCollapsed = collapsed.has(m.id) && hasChildren;
      n.data('collapsed', isCollapsed ? 'yes' : 'no');
    });
  });
}

// ---------- DOM ----------
const tbody = document.querySelector('#members-table tbody');
const listSection = document.getElementById('list-section');
const diagramSection = document.getElementById('diagram-section');
const dialogBackdrop = document.getElementById('dialog-backdrop');
const form = document.getElementById('member-form');
const formTitle = document.getElementById('form-title');
const nodeMenu = document.getElementById('node-menu');

// ---------- API ----------
const apiList    = ()        => fetch('/api/members').then(r => r.json());
const apiCreate  = (b)       => fetch('/api/members',     { method:'POST',   headers:{'Content-Type':'application/json'}, body: JSON.stringify(b) }).then(r => r.json());
const apiUpdate  = (id, b)   => fetch(`/api/members/${id}`,{ method:'PUT',    headers:{'Content-Type':'application/json'}, body: JSON.stringify(b) }).then(r => r.json());
const apiDelete  = (id)      => fetch(`/api/members/${id}`,{ method:'DELETE' }).then(r => r.json());
const apiReplace = (members) => fetch('/api/members',     { method:'PUT',    headers:{'Content-Type':'application/json'}, body: JSON.stringify({ members }) }).then(r => r.json());

// ---------- Undo / Redo ----------
const history = { undo: [], redo: [] };
const HISTORY_LIMIT = 50;
function snapshot() { return JSON.stringify(members); }
function pushHistory() {
  history.undo.push(snapshot());
  if (history.undo.length > HISTORY_LIMIT) history.undo.shift();
  history.redo.length = 0;
  updateHistoryButtons();
}
function updateHistoryButtons() {
  document.getElementById('undo-btn').disabled = history.undo.length === 0;
  document.getElementById('redo-btn').disabled = history.redo.length === 0;
}
async function undo() {
  if (!history.undo.length) return;
  history.redo.push(snapshot());
  const snap = JSON.parse(history.undo.pop());
  await apiReplace(snap);
  await loadMembers({ keepHistory: true });
  updateHistoryButtons();
}
async function redo() {
  if (!history.redo.length) return;
  history.undo.push(snapshot());
  const snap = JSON.parse(history.redo.pop());
  await apiReplace(snap);
  await loadMembers({ keepHistory: true });
  updateHistoryButtons();
}

async function loadMembers(opts = {}) {
  members = await apiList();
  ensurePositions();
  renderTable();
  renderGraph();
  populateParentSelects();
  if (!opts.keepHistory) updateHistoryButtons();
}

// ---------- Tabs ----------
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.tab;
    listSection.hidden = tab !== 'list';
    diagramSection.hidden = tab !== 'diagram';
    if (tab === 'diagram' && cy) cy.resize();
  });
});

// ---------- Helpers ----------
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[c]);

const nameOf = id => (members.find(x => x.id === id) || {}).name || '';

function lifeString(m) {
  const deceased = m.deathYear != null && m.deathYear !== '';
  if (!deceased) return '';
  if (m.birthYear || m.deathYear) return `${m.birthYear ?? ''} ~ ${m.deathYear ?? ''}`;
  return '';
}

function ensurePositions() {
  let idx = 0;
  for (const m of members) {
    if (m.x == null || m.y == null) {
      m.x = 100 + (idx % 6) * 180;
      m.y = 100 + Math.floor(idx / 6) * 130;
      idx++;
    }
  }
}

// ---------- Table View ----------
function renderTable() {
  tbody.innerHTML = '';
  for (const m of members) {
    const tr = document.createElement('tr');
    const life = lifeString(m);
    tr.innerHTML = `
      <td>${escapeHtml(m.name)}</td>
      <td>${({male:'男',female:'女'})[m.gender] || '未知'}</td>
      <td>${life}</td>
      <td>${escapeHtml(nameOf(m.fatherId))}</td>
      <td>${escapeHtml(nameOf(m.motherId))}</td>
      <td>${escapeHtml(m.notes || '')}</td>
      <td class="actions">
        <button data-edit="${m.id}">编辑</button>
        <button class="del-btn" data-del="${m.id}">删除</button>
      </td>`;
    tbody.appendChild(tr);
  }
}

tbody.addEventListener('click', async (e) => {
  const editId = e.target.dataset.edit;
  const delId = e.target.dataset.del;
  if (editId) {
    showForm(members.find(m => m.id === editId));
  } else if (delId) {
    if (!confirm('确认删除?')) return;
    pushHistory();
    await apiDelete(delId);
    loadMembers({ keepHistory: true });
  }
});

document.getElementById('add-btn').addEventListener('click', () => showForm(null));

// ---------- Form Dialog ----------
const tomSelectInstances = {};
function setParentValue(name, value) {
  if (tomSelectInstances[name]) tomSelectInstances[name].setValue(value ?? '', true);
  else if (form.elements[name]) form.elements[name].value = value ?? '';
}
function populateParentSelects() {
  for (const sel of form.querySelectorAll('select[name="fatherId"], select[name="motherId"]')) {
    const name = sel.name;
    if (tomSelectInstances[name]) {
      tomSelectInstances[name].destroy();
      delete tomSelectInstances[name];
    }
    const current = sel.value;
    sel.innerHTML = '<option value="">--</option>' +
      members.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('');
    sel.value = current;
    tomSelectInstances[name] = new TomSelect(sel, {
      create: false,
      allowEmptyOption: true,
      maxOptions: null,
      placeholder: '搜索或选择...'
    });
  }
}

function showForm(member, prefill = {}) {
  populateParentSelects();
  form.reset();
  // form.reset doesn't refresh TomSelect widgets; clear them explicitly.
  for (const ts of Object.values(tomSelectInstances)) ts.setValue('', true);
  if (member) {
    formTitle.textContent = '编辑成员';
    for (const k of ['id','name','gender','birthYear','deathYear','notes']) {
      if (form.elements[k]) form.elements[k].value = member[k] ?? '';
    }
    setParentValue('fatherId', member.fatherId);
    setParentValue('motherId', member.motherId);
    const isDeceased = member.deathYear != null && member.deathYear !== '';
    form.elements.status.value = isDeceased ? 'deceased' : 'alive';
  } else {
    formTitle.textContent = '添加成员';
    form.elements.id.value = '';
    for (const [k, v] of Object.entries(prefill)) {
      if (k.startsWith('_')) continue;
      if (k === 'fatherId' || k === 'motherId') setParentValue(k, v);
      else if (form.elements[k]) form.elements[k].value = v ?? '';
    }
    form.elements.status.value = 'alive';
  }
  updateDeathYearVisibility();
  form._pending = {
    position: prefill._position || null,
    spouseOf: prefill._spouseOf || null,
    parentOf: prefill._parentOf || null,
    parentRole: prefill._parentRole || null
  };
  dialogBackdrop.hidden = false;
}

function hideForm() {
  dialogBackdrop.hidden = true;
  form._pending = null;
}

function updateDeathYearVisibility() {
  const status = form.elements.status.value;
  const label = document.getElementById('death-year-label');
  if (status === 'alive') {
    label.hidden = true;
    form.elements.deathYear.value = '';
  } else {
    label.hidden = false;
  }
}
form.querySelectorAll('input[name="status"]').forEach(r => {
  r.addEventListener('change', updateDeathYearVisibility);
});

document.getElementById('cancel-btn').addEventListener('click', hideForm);
dialogBackdrop.addEventListener('click', (e) => {
  if (e.target === dialogBackdrop) hideForm();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  pushHistory();
  const fd = new FormData(form);
  const body = {};
  for (const [k, v] of fd.entries()) {
    if (k === 'birthYear' || k === 'deathYear') {
      body[k] = v === '' ? null : Number(v);
    } else {
      body[k] = v;
    }
  }
  const id = body.id;
  delete body.id;
  // Status radio: enforce deathYear=null when alive
  if (body.status === 'alive') body.deathYear = null;
  delete body.status;
  const pending = form._pending || {};
  if (pending.position) {
    body.x = pending.position.x;
    body.y = pending.position.y;
  }

  let savedId = id;
  if (id) {
    await apiUpdate(id, body);
  } else {
    const created = await apiCreate(body);
    savedId = created.id;
    // Spouse linkage: update both sides' spouseIds
    if (pending.spouseOf) {
      const partner = members.find(m => m.id === pending.spouseOf);
      if (partner) {
        const partnerSpouses = Array.from(new Set([...(partner.spouseIds || []), created.id]));
        await apiUpdate(partner.id, { spouseIds: partnerSpouses });
        await apiUpdate(created.id, { spouseIds: [partner.id] });
      }
    }
    // Parent linkage: set the existing child's fatherId or motherId to this new parent
    if (pending.parentOf && pending.parentRole) {
      const field = pending.parentRole === 'father' ? 'fatherId' : 'motherId';
      await apiUpdate(pending.parentOf, { [field]: created.id });
    }
  }
  hideForm();
  await loadMembers();
});

// ---------- Cytoscape Diagram ----------
function buildElements() {
  const nodes = members.map(m => {
    const hasChildren = members.some(c => c.fatherId === m.id || c.motherId === m.id);
    const isCollapsed = collapsed.has(m.id) && hasChildren;
    const life = lifeString(m);
    const label = m.name + (life ? `\n${life}` : '');
    const deceased = m.deathYear != null && m.deathYear !== '';
    return {
      data: {
        id: m.id,
        label: isCollapsed ? `${label}\n[+]` : label,
        gender: m.gender || 'unknown',
        collapsed: isCollapsed ? 'yes' : 'no',
        deceased: deceased ? 'yes' : 'no'
      },
      position: { x: m.x, y: m.y }
    };
  });
  const edges = [];
  for (const m of members) {
    if (m.fatherId && members.some(x => x.id === m.fatherId)) {
      edges.push({ data: { id: `f-${m.fatherId}-${m.id}`, source: m.fatherId, target: m.id, kind: 'parent' } });
    }
    if (m.motherId && members.some(x => x.id === m.motherId)) {
      edges.push({ data: { id: `m-${m.motherId}-${m.id}`, source: m.motherId, target: m.id, kind: 'parent' } });
    }
  }
  // Spouse edges (avoid duplicates)
  const seenSpouse = new Set();
  for (const m of members) {
    for (const sId of (m.spouseIds || [])) {
      const key = [m.id, sId].sort().join('|');
      if (seenSpouse.has(key)) continue;
      seenSpouse.add(key);
      if (members.some(x => x.id === sId)) {
        edges.push({ data: { id: `s-${key}`, source: m.id, target: sId, kind: 'spouse' } });
      }
    }
  }
  return [...nodes, ...edges];
}

function renderGraph() {
  const elements = buildElements();
  if (!cy) {
    cy = cytoscape({
      container: document.getElementById('canvas'),
      elements,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': '#e3f2fd',
            'border-width': 2,
            'border-color': '#1976d2',
            'label': 'data(label)',
            'text-valign': 'center',
            'text-halign': 'center',
            'text-wrap': 'wrap',
            'font-size': 13,
            'width': 110,
            'height': 56,
            'shape': 'round-rectangle',
            'color': '#222'
          }
        },
        { selector: 'node[gender = "male"]',    style: { 'background-color': '#e3f2fd', 'border-color': '#1976d2' } },
        { selector: 'node[gender = "female"]',  style: { 'background-color': '#fce4ec', 'border-color': '#c2185b' } },
        { selector: 'node[gender = "unknown"]', style: { 'background-color': '#f5f5f5', 'border-color': '#777' } },
        { selector: 'node[gender = "male"][deceased = "yes"]',    style: { 'background-color': '#c4d4e0', 'border-color': '#7a8a99', 'color': '#555' } },
        { selector: 'node[gender = "female"][deceased = "yes"]',  style: { 'background-color': '#e0c8d2', 'border-color': '#997a85', 'color': '#555' } },
        { selector: 'node[gender = "unknown"][deceased = "yes"]', style: { 'background-color': '#d0d0d0', 'border-color': '#888', 'color': '#555' } },
        { selector: 'node[collapsed = "yes"]',  style: { 'border-style': 'dashed' } },
        { selector: 'node:selected',            style: { 'border-width': 3, 'border-color': '#ff8f00' } },
        {
          selector: 'edge[kind = "parent"]',
          style: {
            'curve-style': 'taxi',
            'taxi-direction': 'vertical',
            'width': 2,
            'line-color': '#8b6e3a',
            'target-arrow-color': '#8b6e3a',
            'target-arrow-shape': 'triangle'
          }
        },
        {
          selector: 'edge[kind = "spouse"]',
          style: {
            'curve-style': 'bezier',
            'width': 2,
            'line-color': '#c2185b',
            'line-style': 'dashed'
          }
        }
      ],
      layout: { name: 'preset' },
      wheelSensitivity: 0.2
    });

    cy.on('tap', 'node', (evt) => showNodeMenu(evt.target));
    cy.on('tap', (evt) => { if (evt.target === cy) hideNodeMenu(); });
    cy.on('pan zoom drag', () => hideNodeMenu());
    cy.on('dragfree', 'node', async (evt) => {
      const n = evt.target;
      const p = n.position();
      const m = members.find(x => x.id === n.id());
      if (!m) return;
      if (Math.round(m.x) === Math.round(p.x) && Math.round(m.y) === Math.round(p.y)) return;
      pushHistory();
      await apiUpdate(n.id(), { x: Math.round(p.x), y: Math.round(p.y) });
      m.x = p.x; m.y = p.y;
    });
  } else {
    cy.json({ elements });
  }
  applyVisibility();
}

// ---------- Node Popup Menu ----------
function showNodeMenu(node) {
  menuTargetId = node.id();
  const m = members.find(x => x.id === menuTargetId);
  if (!m) return;
  nodeMenu.querySelector('.menu-header').textContent = m.name || '(无名)';
  // Update collapse/expand label based on state
  const hasChildren = members.some(c => c.fatherId === m.id || c.motherId === m.id);
  const collapseBtn = nodeMenu.querySelector('[data-action="toggle-collapse"]');
  collapseBtn.hidden = !hasChildren;
  collapseBtn.textContent = collapsed.has(m.id) ? '展开子孙' : '折叠子孙';

  const pos = node.renderedPosition();
  const canvasRect = document.getElementById('canvas').getBoundingClientRect();
  const sectionRect = diagramSection.getBoundingClientRect();
  // Position relative to diagram-section (which is the offsetParent)
  const left = (canvasRect.left - sectionRect.left) + pos.x + 60;
  const top = (canvasRect.top - sectionRect.top) + pos.y - 20;
  nodeMenu.style.left = left + 'px';
  nodeMenu.style.top = top + 'px';
  nodeMenu.hidden = false;
}

function hideNodeMenu() {
  nodeMenu.hidden = true;
  menuTargetId = null;
}

nodeMenu.addEventListener('click', async (e) => {
  const action = e.target.dataset.action;
  if (!action || !menuTargetId) return;
  const target = members.find(m => m.id === menuTargetId);
  if (!target) return;
  const targetId = target.id;
  hideNodeMenu();

  if (action === 'toggle-collapse') {
    if (collapsed.has(targetId)) collapsed.delete(targetId);
    else collapsed.add(targetId);
    saveCollapsed();
    renderGraph();
  } else if (action === 'edit') {
    showForm(target);
  } else if (action === 'add-child') {
    // Count existing children to offset position so siblings don't stack
    const existingChildren = members.filter(m => m.fatherId === targetId || m.motherId === targetId);
    const offset = existingChildren.length;
    const prefill = {};
    if (target.gender === 'female') prefill.motherId = targetId;
    else prefill.fatherId = targetId;
    prefill._position = {
      x: (target.x || 0) + (offset - existingChildren.length / 2) * 140,
      y: (target.y || 0) + 140
    };
    showForm(null, prefill);
  } else if (action === 'add-spouse') {
    const prefill = {
      gender: target.gender === 'male' ? 'female' : (target.gender === 'female' ? 'male' : 'unknown'),
      _spouseOf: targetId,
      _position: { x: (target.x || 0) + 160, y: target.y }
    };
    showForm(null, prefill);
  } else if (action === 'add-father' || action === 'add-mother') {
    const role = action === 'add-father' ? 'father' : 'mother';
    const prefill = {
      gender: role === 'father' ? 'male' : 'female',
      _parentOf: targetId,
      _parentRole: role,
      _position: {
        x: (target.x || 0) + (role === 'father' ? -80 : 80),
        y: (target.y || 0) - 140
      }
    };
    showForm(null, prefill);
  } else if (action === 'delete') {
    if (!confirm(`确认删除 "${target.name}"?`)) return;
    pushHistory();
    await apiDelete(targetId);
    await loadMembers({ keepHistory: true });
  }
});

// ---------- Toolbar ----------
document.getElementById('fit-btn')?.addEventListener('click', () => {
  if (cy) cy.fit(null, 40);
});

document.getElementById('undo-btn')?.addEventListener('click', undo);
document.getElementById('redo-btn')?.addEventListener('click', redo);

window.addEventListener('keydown', (e) => {
  // Ignore when typing in an input/textarea
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if ((e.key === 'y') || (e.key === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
});

// ---------- Boot ----------
loadMembers();
