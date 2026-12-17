// ═══════════════════════════════════════════════════════
// VIEW 5 — Knowledge Base (Files / Knowledge Graph)
// Full: directory tree, file viewer, search, D3 knowledge graph
// ═══════════════════════════════════════════════════════

const { escapeHtml, formatAge } = window.sanctumUtils;
const state = window.sanctumState;
const api = window.sanctumApi;

const container = document.querySelector('#view-reliquary');

let allFiles = [];
let selectedPath = null;
let filterText = '';
let expandedDirs = new Set(JSON.parse(localStorage.getItem('dashboard:kb:expanded') || '[]'));
let activeTab = 'files'; // 'files' or 'graph'
let graphData = null;
let simulation = null;
let graphExclude = new Set(['skills']); // Exclude skills by default (629 nodes overwhelm the graph)
let searchTimeout = null;
let searchResults = null;

export { openFile };

export function init() {
  render();
  loadFiles();
}

async function loadFiles() {
  try {
    const files = await api('/api/memory/files');
    allFiles = Array.isArray(files) ? files : [];
    if (expandedDirs.size === 0) {
      for (const f of allFiles) {
        const p = (f.path || f);
        const parts = p.split('/');
        if (parts.length > 1) expandedDirs.add(parts[0]);
      }
    }
    renderTree();
  } catch {
    const el = document.querySelector('#rel-tree');
    if (el) el.innerHTML = '<div class="empty-state">Failed to load memory files</div>';
  }
}

function render() {
  container.innerHTML = `
    <div class="rel-tab-bar">
      <button class="rel-tab ${activeTab === 'files' ? 'active' : ''}" data-tab="files">📜 Files</button>
      <button class="rel-tab ${activeTab === 'graph' ? 'active' : ''}" data-tab="graph">🕸️ Knowledge Graph</button>
    </div>

    <div class="rel-files-view" style="${activeTab === 'files' ? '' : 'display:none'}">
      <!-- Full-text search bar -->
      <div class="rel-fulltext-search-bar">
        <input type="text" class="rel-search rel-fulltext-input" placeholder="Search all files..." id="rel-fulltext-search" />
        <span id="rel-search-status" class="rel-search-status"></span>
      </div>
      <div id="rel-search-results" class="rel-search-results" style="display:none"></div>

      <div class="rel-layout">
        <!-- Left: file tree -->
        <div class="panel rel-tree-panel">
          <div class="panel-header">
            <span class="panel-title">Files</span>
            <button class="btn btn-small" id="rel-reload">↻</button>
          </div>
          <div style="padding:6px 8px;border-bottom:1px solid var(--border-dim)">
            <input type="text" class="rel-search" placeholder="Filter files..." id="rel-filter" />
          </div>
          <div class="panel-body rel-tree-body" id="rel-tree">
            <div class="empty-state">Loading...</div>
          </div>
        </div>

        <!-- Right: file content viewer -->
        <div class="panel rel-content-panel">
          <div class="panel-header">
            <span class="panel-title" id="rel-filename">Select a file</span>
            <span id="rel-meta" style="font-family:var(--font-mono);font-size:0.65rem;color:var(--text-muted)"></span>
          </div>
          <div class="panel-body rel-content-body" id="rel-content">
            <div class="empty-state">Select a file from the tree.</div>
          </div>
        </div>
      </div>
    </div>

    <div class="rel-graph-view" style="${activeTab === 'graph' ? '' : 'display:none'}">
      <div class="panel" style="height:calc(100vh - 140px);display:flex;flex-direction:column">
        <div class="panel-header" style="display:flex;align-items:center;gap:12px">
          <span class="panel-title">Knowledge Graph</span>
          <span id="graph-stats" style="font-family:var(--font-mono);font-size:0.6rem;color:var(--text-muted)"></span>
          <div style="margin-left:auto;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${['entities','projects','areas','memory','skills','templates'].map(f => `
              <label style="font-size:0.6rem;color:var(--text-muted)">
                <input type="checkbox" class="graph-folder-toggle" data-folder="${f}" ${graphExclude.has(f) ? '' : 'checked'} style="margin-right:2px">${f}
              </label>
            `).join('')}
            <label style="font-size:0.6rem;color:var(--text-muted)">
              <input type="checkbox" id="graph-labels" checked style="margin-right:3px">Labels
            </label>
            <button class="btn btn-small" id="graph-reload">↻ Reload</button>
          </div>
        </div>
        <div id="graph-container" style="flex:1;position:relative;overflow:hidden;background:var(--bg-void)">
          <div class="empty-state" id="graph-loading">Loading knowledge graph...</div>
        </div>
        <div class="rel-graph-legend">
          <span class="rel-legend-item"><span class="rel-legend-dot" style="background:#52b788"></span>Entities</span>
          <span class="rel-legend-item"><span class="rel-legend-dot" style="background:#5390d9"></span>Projects</span>
          <span class="rel-legend-item"><span class="rel-legend-dot" style="background:#e8985e"></span>Areas</span>
          <span class="rel-legend-item"><span class="rel-legend-dot" style="background:#888"></span>Memory</span>
          <span class="rel-legend-item"><span class="rel-legend-dot" style="background:#c062cb"></span>Skills</span>
          <span class="rel-legend-item"><span class="rel-legend-dot" style="background:#e63946"></span>Other</span>
        </div>
      </div>
    </div>

    <div class="rel-tooltip" id="graph-tooltip" style="display:none"></div>
  `;

  // Tab switching
  container.querySelectorAll('.rel-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      container.querySelectorAll('.rel-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === activeTab));
      container.querySelector('.rel-files-view').style.display = activeTab === 'files' ? '' : 'none';
      container.querySelector('.rel-graph-view').style.display = activeTab === 'graph' ? '' : 'none';
      if (activeTab === 'graph' && !graphData) loadGraph();
    });
  });

  document.querySelector('#rel-reload')?.addEventListener('click', loadFiles);
  document.querySelector('#rel-filter')?.addEventListener('input', (e) => {
    filterText = e.target.value.toLowerCase();
    renderTree();
  });
  document.querySelector('#graph-reload')?.addEventListener('click', () => { graphData = null; loadGraph(); });
  container.querySelectorAll('.graph-folder-toggle').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) graphExclude.delete(cb.dataset.folder);
      else graphExclude.add(cb.dataset.folder);
      graphData = null;
      loadGraph();
    });
  });
  document.querySelector('#graph-labels')?.addEventListener('change', () => {
    const labels = document.querySelectorAll('.graph-label');
    const show = document.querySelector('#graph-labels').checked;
    labels.forEach(l => l.style.display = show ? '' : 'none');
  });

  // Full-text search (debounced)
  document.querySelector('#rel-fulltext-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    clearTimeout(searchTimeout);
    if (!q) {
      clearSearchResults();
      return;
    }
    searchTimeout = setTimeout(() => runFulltextSearch(q), 300);
  });

  if (activeTab === 'graph') loadGraph();
}

// ─── Knowledge Graph (D3.js) ────────────────────────

async function loadGraph() {
  const loadingEl = document.querySelector('#graph-loading');
  if (loadingEl) loadingEl.style.display = '';

  try {
    const excludeParam = graphExclude.size > 0 ? `?exclude=${[...graphExclude].join(',')}` : '';
    const data = await api(`/api/vault/graph${excludeParam}`);
    graphData = data;
    const statsEl = document.querySelector('#graph-stats');
    if (statsEl) statsEl.textContent = `${data.nodes.length} nodes · ${data.edges.length} edges`;
    if (loadingEl) loadingEl.style.display = 'none';
    renderGraph(data);
  } catch (err) {
    if (loadingEl) loadingEl.innerHTML = `<span style="color:var(--danger)">Error: ${escapeHtml(err.message)}</span>`;
  }
}

function renderGraph(data) {
  const graphContainer = document.querySelector('#graph-container');
  if (!graphContainer || typeof d3 === 'undefined') {
    if (graphContainer) graphContainer.innerHTML = '<div class="empty-state">D3.js not loaded</div>';
    return;
  }

  // Too many nodes — show warning instead of rendering
  if (data.nodes.length > 500) {
    graphContainer.innerHTML = `<div class="empty-state" style="color:var(--amber,orange)">
      ⚠ Knowledge graph has ${data.nodes.length} nodes — too many to render performantly.<br>
      Use the folder toggles above to exclude categories and reduce the node count below 500.
    </div>`;
    return;
  }

  // Clear existing
  graphContainer.querySelectorAll('svg').forEach(s => s.remove());

  const width = graphContainer.clientWidth;
  const height = graphContainer.clientHeight;

  const COLORS = {
    entities: '#2563eb',   // Blue — entity data
    projects: '#5390d9',   // Blue — active projects
    areas:    '#BD3622',   // Red — knowledge areas
    memory:   '#888C8D',   // Leadbelcher — memory
    skills:   '#33cc55',   // Green — active skills
  };
  const DEFAULT_COLOR = '#BD3622';

  // Prepare nodes and edges — make copies so D3 can mutate them
  const nodes = data.nodes.map(n => ({
    ...n,
    color: COLORS[n.folder] || DEFAULT_COLOR,
  }));
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const edges = data.edges.filter(e => nodeMap.has(e.source) && nodeMap.has(e.target))
    .map(e => ({ source: e.source, target: e.target }));

  // Count connections for sizing
  const connCount = new Map();
  edges.forEach(e => {
    connCount.set(e.source, (connCount.get(e.source) || 0) + 1);
    connCount.set(e.target, (connCount.get(e.target) || 0) + 1);
  });

  const svg = d3.select(graphContainer).append('svg')
    .attr('width', width)
    .attr('height', height)
    .style('background', 'var(--bg-void)');

  // Zoom container
  const g = svg.append('g');
  const nodeCount = nodes.length;
  const labelZoomThreshold = nodeCount > 200 ? 0.7 : 0.5;

  svg.call(d3.zoom()
    .scaleExtent([0.1, 5])
    .on('zoom', (event) => {
      g.attr('transform', event.transform);
      // Level-of-detail: hide labels when zoomed out
      const showLabels = event.transform.k >= labelZoomThreshold;
      const labelsCheckbox = document.querySelector('#graph-labels');
      const userWantsLabels = labelsCheckbox ? labelsCheckbox.checked : true;
      g.selectAll('.graph-label').style('display', (showLabels && userWantsLabels) ? '' : 'none');
    })
  );

  // Edges
  const link = g.append('g')
    .selectAll('line')
    .data(edges)
    .join('line')
    .attr('stroke', '#3A3530')
    .attr('stroke-opacity', 0.5)
    .attr('stroke-width', 1);

  // Nodes
  const node = g.append('g')
    .selectAll('circle')
    .data(nodes)
    .join('circle')
    .attr('r', d => {
      const conn = connCount.get(d.id) || 0;
      return Math.max(4, Math.min(16, 4 + conn * 2));
    })
    .attr('fill', d => d.color)
    .attr('stroke', '#0A0807')
    .attr('stroke-width', 1.5)
    .attr('cursor', 'pointer')
    .call(d3.drag()
      .on('start', dragStarted)
      .on('drag', dragged)
      .on('end', dragEnded)
    );

  // Labels
  const label = g.append('g')
    .selectAll('text')
    .data(nodes)
    .join('text')
    .attr('class', 'graph-label')
    .text(d => truncLabel(d.label, 24))
    .attr('font-size', d => {
      const conn = connCount.get(d.id) || 0;
      return conn > 3 ? '10px' : '8px';
    })
    .attr('font-family', 'var(--font-mono)')
    .attr('fill', 'var(--text-secondary)')
    .attr('dx', d => {
      const conn = connCount.get(d.id) || 0;
      return Math.max(4, Math.min(16, 4 + conn * 2)) + 4;
    })
    .attr('dy', 3)
    .attr('pointer-events', 'none');

  // Tooltip
  const tooltip = document.querySelector('#graph-tooltip');

  node.on('mouseover', (event, d) => {
    if (!tooltip) return;
    const conn = connCount.get(d.id) || 0;
    let html = `<strong>${escapeHtml(d.label)}</strong><br>`;
    html += `<span style="color:${d.color}">● ${escapeHtml(d.folder)}</span>`;
    if (d.tags && d.tags.length) html += `<br>Tags: ${d.tags.map(t => `<span class="rel-tag-badge">${escapeHtml(t)}</span>`).join(' ')}`;
    if (d.status) html += `<br>Status: <span class="rel-status-${escapeHtml(d.status)}">${escapeHtml(d.status)}</span>`;
    html += `<br>${conn} connection${conn !== 1 ? 's' : ''}`;
    tooltip.innerHTML = html;
    tooltip.style.display = 'block';
    tooltip.style.left = (event.pageX + 12) + 'px';
    tooltip.style.top = (event.pageY - 8) + 'px';
  }).on('mousemove', (event) => {
    if (tooltip) {
      tooltip.style.left = (event.pageX + 12) + 'px';
      tooltip.style.top = (event.pageY - 8) + 'px';
    }
  }).on('mouseout', () => {
    if (tooltip) tooltip.style.display = 'none';
  });

  // Click → open in Files tab
  node.on('click', (event, d) => {
    activeTab = 'files';
    container.querySelectorAll('.rel-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === activeTab));
    container.querySelector('.rel-files-view').style.display = '';
    container.querySelector('.rel-graph-view').style.display = 'none';
    // Expand parent dirs and open file
    const parts = d.id.split('/');
    let path = '';
    for (let i = 0; i < parts.length - 1; i++) {
      path = path ? path + '/' + parts[i] : parts[i];
      expandedDirs.add(path);
    }
    openFile(d.id);
  });

  // Force simulation
  if (simulation) simulation.stop();
  simulation = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(edges).id(d => d.id).distance(80))
    .force('charge', d3.forceManyBody().strength(-200))
    .force('center', d3.forceCenter(width / 2, height / 2))
    // A light pull to the middle, so notes without links stay in view
    .force('x', d3.forceX(width / 2).strength(0.08))
    .force('y', d3.forceY(height / 2).strength(0.16))
    .force('collision', d3.forceCollide().radius(d => {
      const conn = connCount.get(d.id) || 0;
      return Math.max(4, Math.min(16, 4 + conn * 2)) + 8;
    }))
    .on('tick', () => {
      link
        .attr('x1', d => d.source.x)
        .attr('y1', d => d.source.y)
        .attr('x2', d => d.target.x)
        .attr('y2', d => d.target.y);
      node
        .attr('cx', d => d.x)
        .attr('cy', d => d.y);
      label
        .attr('x', d => d.x)
        .attr('y', d => d.y);
    });

  function dragStarted(event, d) {
    if (!event.active) simulation.alphaTarget(0.3).restart();
    d.fx = d.x;
    d.fy = d.y;
  }
  function dragged(event, d) {
    d.fx = event.x;
    d.fy = event.y;
  }
  function dragEnded(event, d) {
    if (!event.active) simulation.alphaTarget(0);
    d.fx = null;
    d.fy = null;
  }
}

function truncLabel(str, max) {
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

// ─── Tree Rendering ──────────────────────────────────
function buildTree(files) {
  const root = { _files: [] };
  for (const f of files) {
    const path = f.path || f;
    const name = f.name || path;
    if (filterText && !path.toLowerCase().includes(filterText) && !name.toLowerCase().includes(filterText)) continue;
    const parts = path.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!node[parts[i]]) node[parts[i]] = { _files: [] };
      node = node[parts[i]];
    }
    node._files.push({ path, name: parts[parts.length - 1], size: f.size, modified: f.modified || f.mtime });
  }
  return root;
}

function renderTree() {
  const el = document.querySelector('#rel-tree');
  if (!el) return;
  if (!allFiles.length) {
    el.innerHTML = '<div class="empty-state" style="padding:16px">No memory files found</div>';
    return;
  }
  const tree = buildTree(allFiles);
  el.innerHTML = renderNode(tree, '');
  el.addEventListener('click', handleTreeClick);
}

function renderNode(node, prefix) {
  let html = '';
  const dirs = Object.keys(node).filter(k => k !== '_files').sort();
  for (const dir of dirs) {
    const dirPath = prefix ? `${prefix}/${dir}` : dir;
    const isExpanded = expandedDirs.has(dirPath);
    const fileCount = countFiles(node[dir]);
    html += `
      <div class="rel-dir-item" data-dir="${escapeHtml(dirPath)}">
        <span class="rel-dir-icon">${isExpanded ? '▾' : '▸'}</span>
        <span class="rel-dir-name">${escapeHtml(dir)}/</span>
        <span class="rel-dir-count">${fileCount}</span>
      </div>
    `;
    if (isExpanded) {
      html += `<div class="rel-dir-children">${renderNode(node[dir], dirPath)}</div>`;
    }
  }
  for (const f of (node._files || []).sort((a, b) => a.name.localeCompare(b.name))) {
    const isActive = selectedPath === f.path;
    html += `
      <div class="rel-file-item${isActive ? ' active' : ''}" data-path="${escapeHtml(f.path)}">
        <span class="rel-file-icon">${fileIcon(f.name)}</span>
        <span class="rel-file-name">${escapeHtml(f.name)}</span>
        ${f.size != null ? `<span class="rel-file-size">${formatFileSize(f.size)}</span>` : ''}
      </div>
    `;
  }
  return html;
}

function countFiles(node) {
  let count = (node._files || []).length;
  for (const k of Object.keys(node).filter(k => k !== '_files')) {
    count += countFiles(node[k]);
  }
  return count;
}

function fileIcon(name) {
  if (name.endsWith('.md')) return '📜';
  if (name.endsWith('.json')) return '⚙';
  if (name.endsWith('.yaml') || name.endsWith('.yml')) return '📋';
  if (name.endsWith('.log')) return '📝';
  if (name.endsWith('.py')) return '🐍';
  return '📄';
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + 'B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'K';
  return (bytes / (1024 * 1024)).toFixed(1) + 'M';
}

function handleTreeClick(e) {
  const dirItem = e.target.closest('.rel-dir-item');
  if (dirItem) {
    const dir = dirItem.dataset.dir;
    if (expandedDirs.has(dir)) expandedDirs.delete(dir);
    else expandedDirs.add(dir);
    localStorage.setItem('dashboard:kb:expanded', JSON.stringify([...expandedDirs]));
    renderTree();
    return;
  }
  const fileItem = e.target.closest('.rel-file-item');
  if (fileItem) {
    openFile(fileItem.dataset.path);
  }
}

// ─── File Viewer ─────────────────────────────────────
async function openFile(path) {
  selectedPath = path;
  renderTree();

  const nameEl = document.querySelector('#rel-filename');
  const metaEl = document.querySelector('#rel-meta');
  const contentEl = document.querySelector('#rel-content');

  if (nameEl) nameEl.textContent = path;
  if (metaEl) metaEl.textContent = '';
  if (contentEl) contentEl.innerHTML = '<div class="empty-state">Loading...</div>';

  try {
    const { content } = await api(`/api/memory/file?path=${encodeURIComponent(path)}`);

    const fileMeta = allFiles.find(f => (f.path || f) === path);
    if (metaEl && fileMeta) {
      const parts = [];
      if (fileMeta.size != null) parts.push(formatFileSize(fileMeta.size));
      if (fileMeta.modified || fileMeta.mtime) {
        const age = Date.now() - new Date(fileMeta.modified || fileMeta.mtime).getTime();
        parts.push(`modified ${formatAge(age)} ago`);
      }
      metaEl.textContent = parts.join(' · ');
    }

    if (contentEl) {
      const isMarkdown = path.endsWith('.md');
      const isJson = path.endsWith('.json');

      if (isJson) {
        try {
          const formatted = JSON.stringify(JSON.parse(content), null, 2);
          contentEl.innerHTML = `<pre class="rel-pre">${escapeHtml(formatted)}</pre>`;
        } catch {
          contentEl.innerHTML = `<pre class="rel-pre">${escapeHtml(content)}</pre>`;
        }
      } else if (isMarkdown) {
        contentEl.innerHTML = renderMarkdown(content, path);
      } else {
        contentEl.innerHTML = `<pre class="rel-pre">${escapeHtml(content)}</pre>`;
      }
    }
  } catch (err) {
    if (contentEl) contentEl.innerHTML = `<div class="empty-state" style="color:var(--danger)">Error: ${escapeHtml(err.message)}</div>`;
  }
}

// ─── Enhanced Markdown Renderer ──────────────────────

function renderMarkdown(text, filePath) {
  let html = '';

  // Extract and render YAML frontmatter
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  let body = text;
  if (fmMatch) {
    body = text.slice(fmMatch[0].length);
    const fm = parseFrontmatter(fmMatch[1]);
    html += renderFrontmatterCard(fm, filePath);
  }

  // Render markdown body
  html += `<div class="rel-markdown">${renderMarkdownBody(body)}</div>`;

  // If entity file, add backlinks section
  if (filePath && filePath.startsWith('entities/') && graphData) {
    html += renderBacklinks(filePath);
  }

  return html;
}

function parseFrontmatter(fmText) {
  const fm = {};
  for (const line of fmText.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    if (raw.startsWith('[') && raw.endsWith(']')) {
      fm[key] = raw.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean);
    } else {
      fm[key] = raw;
    }
  }
  return fm;
}

function renderFrontmatterCard(fm, filePath) {
  const isEntity = filePath && filePath.startsWith('entities/');
  let html = `<div class="rel-fm-card${isEntity ? ' rel-entity-card' : ''}">`;

  // Entity header
  if (isEntity) {
    const entityType = fm.entity_type || fm.type || 'entity';
    html += `<div class="rel-entity-type">${escapeHtml(entityType.toUpperCase())}</div>`;
  }

  // Tags
  if (fm.tags && Array.isArray(fm.tags) && fm.tags.length) {
    html += '<div class="rel-fm-tags">';
    for (const tag of fm.tags) {
      html += `<span class="rel-tag-badge">${escapeHtml(tag)}</span>`;
    }
    html += '</div>';
  }

  // Key-value pairs
  const skipKeys = new Set(['tags', 'type', 'entity_type']);
  for (const [key, val] of Object.entries(fm)) {
    if (skipKeys.has(key)) continue;
    const displayVal = Array.isArray(val) ? val.join(', ') : String(val);
    html += `<div class="rel-fm-row">
      <span class="rel-fm-key">${escapeHtml(key)}</span>
      <span class="rel-fm-val">${escapeHtml(displayVal)}</span>
    </div>`;
  }

  html += '</div>';
  return html;
}

function renderBacklinks(filePath) {
  if (!graphData) return '';
  const stem = filePath.replace(/\.md$/, '').split('/').pop().toLowerCase();
  const backlinks = [];

  for (const edge of graphData.edges) {
    const src = typeof edge.source === 'object' ? edge.source.id : edge.source;
    const tgt = typeof edge.target === 'object' ? edge.target.id : edge.target;
    if (tgt === filePath && src !== filePath) backlinks.push(src);
    if (src === filePath && tgt !== filePath) backlinks.push(tgt);
  }

  if (!backlinks.length) return '';

  let html = '<div class="rel-backlinks"><h4>🔗 Connections</h4><div class="rel-backlinks-list">';
  const seen = new Set();
  for (const bl of backlinks) {
    if (seen.has(bl)) continue;
    seen.add(bl);
    const node = graphData.nodes.find(n => n.id === bl);
    const label = node ? node.label : bl;
    html += `<a class="rel-backlink" role="button" tabindex="0" data-path="${escapeHtml(bl)}">${escapeHtml(label)}</a>`;
  }
  html += '</div></div>';

  // Attach click handlers after render
  setTimeout(() => {
    document.querySelectorAll('.rel-backlink').forEach(a => {
      a.addEventListener('click', () => openFile(a.dataset.path));
    });
  }, 0);

  return html;
}

function renderMarkdownBody(text) {
  // Process code blocks first (protect from other transforms)
  const codeBlocks = [];
  let processed = text.replace(/\u0000/g, '').replace(/\r\n/g, '\n').replace(/```(\w*)\n([\s\S]*?)```/g, (m, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang, code });
    return `\u0000${idx}\u0000`;
  });

  // Escape HTML
  processed = escapeHtml(processed);

  // Headings
  processed = processed
    .replace(/^#### (.+)$/gm, '<h5 class="rel-h5">$1</h5>')
    .replace(/^### (.+)$/gm, '<h4 class="rel-h4">$1</h4>')
    .replace(/^## (.+)$/gm, '<h3 class="rel-h3">$1</h3>')
    .replace(/^# (.+)$/gm, '<h2 class="rel-h2">$1</h2>');

  // Tables
  processed = processed.replace(/((?:^\|.+\|\s*$\n?)+)/gm, (tableBlock) => {
    const rows = tableBlock.trim().split('\n').filter(r => r.trim());
    if (rows.length < 2) return tableBlock;
    let html = '<table class="rel-table">';
    // Header
    const headerCells = rows[0].split('|').filter(c => c.trim());
    html += '<thead><tr>' + headerCells.map(c => `<th>${c.trim()}</th>`).join('') + '</tr></thead>';
    // Skip separator row (row[1] is usually ---|----|---)
    html += '<tbody>';
    for (let i = 2; i < rows.length; i++) {
      const cells = rows[i].split('|').filter(c => c.trim());
      html += '<tr>' + cells.map(c => `<td>${c.trim()}</td>`).join('') + '</tr>';
    }
    html += '</tbody></table>';
    return html;
  });

  // Bold, italic, inline code
  processed = processed
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code class="rel-inline-code">$1</code>');

  // Wikilinks → clickable
  processed = processed.replace(/\[\[([^\]|#]+?)(?:\|([^\]]*?))?\]\]/g, (m, target, display) => {
    const label = display || target;
    return `<a class="rel-wikilink" data-link="${target.trim()}">${label.trim()}</a>`;
  });

  // External links [text](url)
  processed = processed.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => /^(https?:|mailto:)/i.test(url)
    ? `<a href="${url}" target="_blank" rel="noopener noreferrer" class="rel-ext-link">${label}</a>`
    : /^[a-z][a-z0-9+.-]*:/i.test(url) ? m // other schemes, such as javascript:, stay plain text
    : `<a class="rel-wikilink" data-link="${url.replace(/^(\.\/)+/, '').replace(/\.md(#.*)?$/, '')}">${label}</a>`);

  // Checkboxes
  processed = processed.replace(/^- \[x\] (.+)$/gm, '<div class="rel-checkbox checked">☑ $1</div>');
  processed = processed.replace(/^- \[ \] (.+)$/gm, '<div class="rel-checkbox">☐ $1</div>');

  // Lists
  processed = processed.replace(/^- (.+)$/gm, '<div class="rel-list-item">• $1</div>');
  processed = processed.replace(/^\d+\. (.+)$/gm, (m, p1) => `<div class="rel-list-item">${m.match(/^\d+/)[0]}. ${p1}</div>`);

  // Horizontal rules
  processed = processed.replace(/^---+$/gm, '<hr class="rel-hr">');

  // Paragraphs
  processed = processed.replace(/\n\n/g, '<br><br>');
  processed = processed.replace(/\n/g, '<br>');

  // Put the code blocks back last, so nothing above changed their text
  processed = processed.replace(/\u0000(\d+)\u0000/g, (m, idx) =>
    `<pre class="rel-code-block"><code>${escapeHtml(codeBlocks[idx]?.code)}</code></pre>`);

  // Attach wikilink click handlers after render
  setTimeout(() => {
    document.querySelectorAll('.rel-wikilink').forEach(a => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        resolveAndOpenWikilink(a.dataset.link);
      });
    });
  }, 0);

  return processed;
}

function resolveAndOpenWikilink(linkText) {
  const target = linkText.toLowerCase().trim();
  // Try exact path match first
  let match = allFiles.find(f => (f.path || f) === target + '.md' || (f.path || f) === target);
  // Try filename match
  if (!match) {
    match = allFiles.find(f => {
      const p = f.path || f;
      const fname = p.split('/').pop().replace(/\.md$/, '').toLowerCase();
      return fname === target;
    });
  }
  // Try partial match
  if (!match) {
    match = allFiles.find(f => {
      const p = (f.path || f).toLowerCase();
      return p.includes(target);
    });
  }
  if (match) {
    openFile(match.path || match);
  }
}

// ─── Full-text Search ────────────────────────────────
async function runFulltextSearch(query) {
  const statusEl = document.querySelector('#rel-search-status');
  const resultsEl = document.querySelector('#rel-search-results');
  if (statusEl) statusEl.textContent = 'Searching...';

  try {
    const data = await api(`/api/search?q=${encodeURIComponent(query)}`);
    const vaultResults = data.results?.vault || [];
    searchResults = vaultResults;

    if (!vaultResults.length) {
      if (resultsEl) {
        resultsEl.style.display = '';
        resultsEl.innerHTML = '<div class="empty-state" style="padding:12px;font-size:0.7rem">No results found</div>';
      }
      if (statusEl) statusEl.textContent = '0 results';
      return;
    }

    if (statusEl) statusEl.textContent = `${vaultResults.length} result${vaultResults.length !== 1 ? 's' : ''}`;
    if (resultsEl) {
      resultsEl.style.display = '';
      resultsEl.innerHTML = vaultResults.map(r => {
        const highlighted = highlightSnippet(escapeHtml(r.snippet), escapeHtml(query));
        return `
          <div class="rel-search-result-item" data-path="${escapeHtml(r.path)}">
            <div class="rel-search-result-path">${escapeHtml(r.path)}</div>
            <div class="rel-search-result-snippet">${highlighted}</div>
          </div>
        `;
      }).join('');

      resultsEl.querySelectorAll('.rel-search-result-item').forEach(item => {
        item.addEventListener('click', () => {
          const path = item.dataset.path;
          // Expand parent dirs
          const parts = path.split('/');
          let dirPath = '';
          for (let i = 0; i < parts.length - 1; i++) {
            dirPath = dirPath ? dirPath + '/' + parts[i] : parts[i];
            expandedDirs.add(dirPath);
          }
          openFile(path);
        });
      });
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = 'Search failed';
    if (resultsEl) {
      resultsEl.style.display = '';
      resultsEl.innerHTML = `<div class="empty-state" style="padding:12px;color:var(--danger);font-size:0.7rem">Error: ${escapeHtml(err.message)}</div>`;
    }
  }
}

function clearSearchResults() {
  searchResults = null;
  const statusEl = document.querySelector('#rel-search-status');
  const resultsEl = document.querySelector('#rel-search-results');
  if (statusEl) statusEl.textContent = '';
  if (resultsEl) { resultsEl.style.display = 'none'; resultsEl.innerHTML = ''; }
}

function highlightSnippet(snippet, query) {
  if (!query) return snippet;
  const re = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  return snippet.replace(re, '<mark class="rel-search-highlight">$1</mark>');
}

// ─── Resize observer for graph ───────────────────────
const resizeObserver = new ResizeObserver(() => {
  if (activeTab === 'graph' && graphData) {
    const container = document.querySelector('#graph-container');
    const svg = container?.querySelector('svg');
    if (svg && container) {
      svg.setAttribute('width', container.clientWidth);
      svg.setAttribute('height', container.clientHeight);
    }
  }
});
setTimeout(() => {
  const gc = document.querySelector('#graph-container');
  if (gc) resizeObserver.observe(gc);
}, 100);
