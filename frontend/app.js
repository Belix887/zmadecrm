const tg = window.Telegram ? window.Telegram.WebApp : null;
if (tg) {
  tg.ready();
  tg.expand();
}

const API_BASE = tg ? 'https://YOUR_BACKEND_DOMAIN_HERE' : 'http://localhost:3000';

let authToken = null;
let currentUser = null;
let cachedProjects = [];
let toastTimeout = null;

const views = {
  login: document.getElementById('login-view'),
  dashboard: document.getElementById('dashboard-view'),
  tasks: document.getElementById('tasks-view'),
  projects: document.getElementById('projects-view'),
  users: document.getElementById('users-view'),
};

function setAuth(token, user) {
  authToken = token;
  currentUser = user;
  const info = document.getElementById('current-user');
  if (user) {
    info.textContent = `${user.name} (${user.roles.join(', ')})`;
  } else {
    info.textContent = '';
  }
}

function showToast(message, type = 'error') {
  let toast = document.getElementById('zmade-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'zmade-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.className = `toast toast-${type}`;
  toast.style.opacity = '1';
  if (toastTimeout) {
    clearTimeout(toastTimeout);
  }
  toastTimeout = setTimeout(() => {
    toast.style.opacity = '0';
  }, 3500);
}

async function api(path, options = {}) {
  const headers = options.headers || {};
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });
  if (!res.ok) {
    let errorText = 'Ошибка запроса';
    try {
      const data = await res.json();
      errorText = data.error || errorText;
    } catch {
      // ignore
    }
    throw new Error(errorText);
  }
  if (res.status === 204) return null;
  return res.json();
}

function showOnly(viewName) {
  Object.entries(views).forEach(([name, el]) => {
    if (!el) return;
    el.classList.toggle('hidden', name !== viewName);
  });
}

// Navigation
document.querySelectorAll('.nav-button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!authToken) {
      showOnly('login');
      return;
    }
    document.querySelectorAll('.nav-button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const view = btn.dataset.view;
    if (view === 'dashboard') {
      loadDashboard();
    } else if (view === 'tasks') {
      loadTasks();
    } else if (view === 'projects') {
      loadProjects();
    } else if (view === 'users') {
      loadUsers();
    }
    showOnly(view);
  });
});

document.getElementById('logout-btn').addEventListener('click', () => {
  setAuth(null, null);
  showOnly('login');
});

// Login form
document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const email = form.email.value;
  const password = form.password.value;
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuth(data.token, data.user);
    showOnly('dashboard');
    document.querySelectorAll('.nav-button').forEach((b) => b.classList.remove('active'));
    document.querySelector('.nav-button[data-view="dashboard"]').classList.add('active');
    loadDashboard();
    startEvents();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Dashboard
async function loadDashboard() {
  try {
    const data = await api('/dashboard');
    renderDashboard(data);
  } catch (err) {
    console.error(err);
  }
}

function renderDashboard(data) {
  const statusList = document.getElementById('status-list');
  statusList.innerHTML = '';
  const total = Object.values(data.byStatus || {}).reduce((a, b) => a + b, 0);
  Object.entries(data.byStatus || {}).forEach(([status, count]) => {
    const row = document.createElement('div');
    row.className = 'bar-row';
    const label = document.createElement('div');
    label.className = 'bar-label';
    label.textContent =
      status === 'new'
        ? 'Новая'
        : status === 'in_progress'
        ? 'В работе'
        : status === 'review'
        ? 'На проверке'
        : status === 'done'
        ? 'Завершена'
        : status;
    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    const pct = total ? (count / total) * 100 : 0;
    fill.style.width = `${pct}%`;
    track.appendChild(fill);
    const value = document.createElement('div');
    value.className = 'bar-value';
    value.textContent = count;
    row.append(label, track, value);
    statusList.appendChild(row);
  });

  const overdue = document.getElementById('overdue-count');
  overdue.innerHTML = `
    <div class="metric">${data.overdueCount}</div>
    <div class="metric-sub">просроченных задач</div>
  `;

  const workload = document.getElementById('workload');
  workload.innerHTML = '';
  const maxWorkload = Math.max(1, ...Object.values(data.workloadByUser || {}));
  Object.entries(data.workloadByUser || {}).forEach(([userId, count]) => {
    const row = document.createElement('div');
    row.className = 'bar-row';
    const label = document.createElement('div');
    label.className = 'bar-label';
    label.textContent = userId;
    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    fill.style.width = `${(count / maxWorkload) * 100}%`;
    track.appendChild(fill);
    const value = document.createElement('div');
    value.className = 'bar-value';
    value.textContent = count;
    row.append(label, track, value);
    workload.appendChild(row);
  });

  const avg = document.getElementById('avg-duration');
  let text = 'нет данных';
  if (data.avgDurationMs != null) {
    const hours = data.avgDurationMs / 1000 / 60 / 60;
    if (hours < 1) {
      text = `${Math.round(hours * 60)} мин`;
    } else {
      text = `${hours.toFixed(1)} ч`;
    }
  }
  avg.innerHTML = `
    <div class="metric">${text}</div>
    <div class="metric-sub">среднее время завершения задачи</div>
    <div class="metric-sub">Всего задач: ${data.tasksCount}, проектов: ${data.projectsCount}</div>
  `;
}

// Tasks
async function loadTasks() {
  try {
    const tasks = await api('/tasks');
    await ensureProjectsLoaded();
    renderTasks(tasks);
  } catch (err) {
    console.error(err);
  }
}

function statusLabel(status) {
  switch (status) {
    case 'new':
      return 'Новая';
    case 'in_progress':
      return 'В работе';
    case 'review':
      return 'На проверке';
    case 'done':
      return 'Завершена';
    default:
      return status;
  }
}

function renderTasks(tasks) {
  const filterStatus = document.getElementById('task-status-filter').value;
  const tbody = document.querySelector('#tasks-table tbody');
  tbody.innerHTML = '';
  tasks
    .filter((t) => !filterStatus || t.status === filterStatus)
    .forEach((t) => {
      const tr = document.createElement('tr');
      const statusClass = `status-${t.status}`;
      const projectName =
        (cachedProjects.find((p) => p.id === t.projectId) || {}).name || t.projectId || '';
      tr.innerHTML = `
        <td>${t.title}</td>
        <td>${projectName}</td>
        <td>${t.executorId || ''}</td>
        <td><span class="status-pill ${statusClass}">${statusLabel(t.status)}</span></td>
        <td>${t.dueDate ? new Date(t.dueDate).toLocaleDateString('ru-RU') : ''}</td>
        <td><button class="secondary" data-task-id="${t.id}">Изменить</button></td>
      `;
      tbody.appendChild(tr);
    });

  tbody.querySelectorAll('button[data-task-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.taskId;
      const task = tasks.find((t) => t.id === id);
      openTaskDialog(task);
    });
  });
}

document.getElementById('task-status-filter').addEventListener('change', () => {
  loadTasks();
});

document.getElementById('create-task-btn').addEventListener('click', () => {
  openTaskDialog(null);
});

async function ensureProjectsLoaded() {
  if (cachedProjects.length > 0) return;
  try {
    cachedProjects = await api('/projects');
  } catch (err) {
    console.error(err);
    cachedProjects = [];
  }
}

async function openTaskDialog(task) {
  await ensureProjectsLoaded();
  const dialog = document.getElementById('task-dialog');
  const form = document.getElementById('task-form');
  form.reset();
  form.id.value = task ? task.id : '';
  form.title.value = task ? task.title : '';
  form.description.value = task ? task.description : '';
  form.status.value = task ? task.status : 'new';
  form.priority.value = task ? task.priority : 'medium';
  form.dueDate.value = task && task.dueDate ? task.dueDate.slice(0, 10) : '';
  const projectSelect = form.projectId;
  if (projectSelect) {
    projectSelect.innerHTML = '<option value="">Без проекта</option>';
    cachedProjects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      projectSelect.appendChild(opt);
    });
    projectSelect.value = task && task.projectId ? task.projectId : '';
  }
  document.getElementById('task-dialog-title').textContent = task ? 'Редактировать задачу' : 'Новая задача';
  const commentsList = document.getElementById('task-comments-list');
  if (commentsList) {
    commentsList.innerHTML = '';
  }
  const newCommentField = form.newComment;
  if (newCommentField) {
    newCommentField.value = '';
  }
  dialog.showModal();

  if (task && task.id) {
    loadTaskComments(task.id);
  }

  dialog.onclose = () => {
    if (dialog.returnValue === 'confirm') {
      saveTaskFromForm();
    }
  };
}

async function saveTaskFromForm() {
  const form = document.getElementById('task-form');
  const id = form.id.value;
  const payload = {
    title: form.title.value,
    description: form.description.value,
    status: form.status.value,
    priority: form.priority.value,
    projectId: form.projectId ? form.projectId.value || null : null,
    dueDate: form.dueDate.value || null,
  };
  try {
    if (id) {
      await api(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/tasks', { method: 'POST', body: JSON.stringify(payload) });
    }
    loadTasks();
    loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// Projects
async function loadProjects() {
  try {
    const projects = await api('/projects');
    const tbody = document.querySelector('#projects-table tbody');
    tbody.innerHTML = '';
    projects.forEach((p) => {
      const statusText =
        p.status === 'active'
          ? 'Активен'
          : p.status === 'paused'
          ? 'На паузе'
          : p.status === 'done'
          ? 'Завершён'
          : p.status || '';
      const priorityText =
        p.priority === 'low'
          ? 'Низкий'
          : p.priority === 'medium'
          ? 'Средний'
          : p.priority === 'high'
          ? 'Высокий'
          : p.priority || '';
      const statusClass =
        p.status === 'active'
          ? 'project-status-active'
          : p.status === 'paused'
          ? 'project-status-paused'
          : p.status === 'done'
          ? 'project-status-done'
          : '';
      const priorityClass =
        p.priority === 'low'
          ? 'project-priority-low'
          : p.priority === 'medium'
          ? 'project-priority-medium'
          : p.priority === 'high'
          ? 'project-priority-high'
          : '';
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${p.name}</td>
        <td>${p.customer || ''}</td>
        <td><span class="project-chip ${statusClass}">${statusText}</span></td>
        <td><span class="project-chip ${priorityClass}">${priorityText}</span></td>
        <td>${p.deadline ? new Date(p.deadline).toLocaleDateString('ru-RU') : ''}</td>
        <td><button class="secondary" data-project-id="${p.id}">Изменить</button></td>
        <td><button class="secondary" data-project-details-id="${p.id}">Детали</button></td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('button[data-project-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.projectId;
        const project = projects.find((p) => p.id === id);
        openProjectDialog(project);
      });
    });

    tbody.querySelectorAll('button[data-project-details-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.projectDetailsId;
        openLeaderProjectDialog(id);
      });
    });
  } catch (err) {
    console.error(err);
  }
}

document.getElementById('create-project-btn').addEventListener('click', () => {
  openProjectDialog(null);
});

function openProjectDialog(project) {
  const dialog = document.getElementById('project-dialog');
  const form = document.getElementById('project-form');
  const titleEl = document.getElementById('project-dialog-title');
  const submitBtn = form.querySelector('button.primary');
  form.reset();
  form.id.value = project ? project.id : '';
  form.name.value = project ? project.name : '';
  form.customer.value = project ? project.customer || '' : '';
  form.status.value = project ? project.status || 'active' : 'active';
  form.priority.value = project ? project.priority || 'medium' : 'medium';
  form.deadline.value = project && project.deadline ? project.deadline.slice(0, 10) : '';
  if (titleEl) {
    titleEl.textContent = project ? 'Редактировать проект' : 'Новый проект';
  }
  if (submitBtn) {
    submitBtn.textContent = project ? 'Сохранить' : 'Создать';
  }
  dialog.showModal();
  dialog.onclose = () => {
    if (dialog.returnValue === 'confirm') {
      saveProjectFromForm();
    }
  };
}

async function saveProjectFromForm() {
  const form = document.getElementById('project-form');
  const id = form.id.value;
  const payload = {
    name: form.name.value,
    customer: form.customer.value,
    status: form.status.value,
    priority: form.priority.value,
    deadline: form.deadline.value || null,
  };
  try {
    if (id) {
      await api(`/projects/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      await api('/projects', { method: 'POST', body: JSON.stringify(payload) });
    }
    loadProjects();
    loadDashboard();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function openLeaderProjectDialog(projectId) {
  try {
    const data = await api(`/leader/project/${projectId}`, { method: 'GET' });
    const container = document.getElementById('leader-project-content');
    const dialog = document.getElementById('leader-project-dialog');
    if (!container || !dialog) return;

    const project = data.project;
    const owner = data.owner;
    const tasks = data.tasks || [];
    const history = data.history || [];

    const tasksHtml =
      tasks.length === 0
        ? '<div class="metric-sub">Нет задач по проекту</div>'
        : `<ul class="leader-list">
        ${tasks
          .map((t) => {
            const statusText = statusLabel(t.status);
            const executorName = t.executor ? t.executor.name : '—';
            const ownerName = t.owner ? t.owner.name : '—';
            return `<li>
              <div class="leader-task-title">${t.title}</div>
              <div class="leader-task-meta">
                <span>Статус: ${statusText}</span>
                <span>Исполнитель: ${executorName}</span>
                <span>Постановщик: ${ownerName}</span>
              </div>
            </li>`;
          })
          .join('')}
      </ul>`;

    const historyHtml =
      history.length === 0
        ? '<div class="metric-sub">История изменений отсутствует</div>'
        : `<ul class="leader-timeline">
        ${history
          .map((h) => {
            const when = new Date(h.createdAt).toLocaleString('ru-RU');
            let title = h.type;
            if (h.type === 'project_created') title = 'Создан проект';
            else if (h.type === 'project_updated') title = 'Изменён проект';
            else if (h.type === 'task_created') title = 'Создана задача';
            else if (h.type === 'task_updated') title = 'Изменена задача';
            return `<li>
              <div class="leader-timeline-title">${title}</div>
              <div class="leader-timeline-meta">${when}</div>
            </li>`;
          })
          .join('')}
      </ul>`;

    container.innerHTML = `
      <h2>Проект: ${project.name}</h2>
      <p class="metric-sub">Заказчик: ${project.customer || '—'}</p>
      <p class="metric-sub">Создал: ${owner ? owner.name : '—'}</p>
      <h3>Задачи</h3>
      ${tasksHtml}
      <h3>История изменений</h3>
      ${historyHtml}
      <menu>
        <button value="close" class="secondary" id="leader-project-close-btn">Закрыть</button>
      </menu>
    `;
    dialog.showModal();
    const closeBtn = document.getElementById('leader-project-close-btn');
    if (closeBtn) {
      closeBtn.onclick = () => dialog.close();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadTaskComments(taskId) {
  const list = document.getElementById('task-comments-list');
  if (!list) return;
  try {
    const comments = await api(`/tasks/${taskId}/comments`);
    if (!comments || comments.length === 0) {
      list.innerHTML = '<div class="metric-sub">Пока нет комментариев</div>';
      return;
    }
    list.innerHTML = comments
      .map((c) => {
        const authorName = c.author ? c.author.name : 'Неизвестно';
        const initials = authorName
          .split(' ')
          .map((p) => p[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        const when = new Date(c.createdAt).toLocaleString('ru-RU');
        return `<div class="comment-item">
          <div class="comment-avatar">${initials || '?'}</div>
          <div class="comment-body">
            <div class="comment-header">
              <span>${authorName}</span>
              <span>${when}</span>
            </div>
            <div class="comment-text">${c.text}</div>
          </div>
        </div>`;
      })
      .join('');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

document.getElementById('add-comment-btn').addEventListener('click', async () => {
  const form = document.getElementById('task-form');
  const taskId = form.id.value;
  const newCommentField = form.newComment;
  if (!taskId) {
    showToast('Сначала сохраните задачу, затем добавьте комментарий', 'error');
    return;
  }
  if (!newCommentField || !newCommentField.value.trim()) {
    showToast('Текст комментария не может быть пустым', 'error');
    return;
  }
  const text = newCommentField.value;
  try {
    await api(`/tasks/${taskId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    newCommentField.value = '';
    loadTaskComments(taskId);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Users
async function loadUsers() {
  try {
    const users = await api('/users');
    const tbody = document.querySelector('#users-table tbody');
    tbody.innerHTML = '';
    users.forEach((u) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${u.name}</td>
        <td>${u.email}</td>
        <td>${u.roles.join(', ')}</td>
        <td>${u.departmentId || ''}</td>
        <td>${u.active ? 'Да' : 'Нет'}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    console.error(err);
  }
}

// SSE realtime events
let eventSource = null;
function startEvents() {
  if (eventSource) {
    eventSource.close();
  }
  eventSource = new EventSource(`${API_BASE}/events`);
  eventSource.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      if (data.type === 'task_updated' || data.type === 'project_updated') {
        loadDashboard();
        if (!views.tasks.classList.contains('hidden')) {
          loadTasks();
        }
        if (!views.projects.classList.contains('hidden')) {
          loadProjects();
        }
      }
    } catch {
      // ignore
    }
  };
}

// Initial
showOnly('login');

