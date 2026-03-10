const http = require('http');
const crypto = require('crypto');
const db = require('./db');

const PORT = 3000;

// Simple in-memory session store
const sessions = new Map(); // token -> userId

// SSE clients for realtime dashboard
const sseClients = new Set();

function sendSseEvent(data) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch (e) {
      // connection broken, will be cleaned up on 'close'
    }
  }
}

function parseBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
        req.connection.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  });
  res.end(JSON.stringify(payload));
}

function notFound(res) {
  sendJson(res, 404, { error: 'Not found' });
}

function getUserFromRequest(req) {
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const token = auth.slice('Bearer '.length);
  const userId = sessions.get(token);
  if (!userId) return null;
  return db.getUserById(userId);
}

function getUserPermissions(user) {
  const roles = db.getAllRoles();
  const userRoles = roles.filter((r) => user.roles.includes(r.id));
  const perms = new Set();
  for (const r of userRoles) {
    if (r.permissions.includes('*')) {
      perms.add('*');
    } else {
      r.permissions.forEach((p) => perms.add(p));
    }
  }
  return perms;
}

function hasPermission(user, permission) {
  if (!user) return false;
  const perms = getUserPermissions(user);
  if (perms.has('*')) return true;
  if (perms.has(permission)) return true;
  return false;
}

function logEvent(type, payload) {
  db.insertLog(type, payload);
}

function computeDashboard(user) {
  const tasks = db.getTasks();
  const projects = db.getProjects();

  const visibleTasks = tasks.filter((t) => {
    if (hasPermission(user, '*') || hasPermission(user, 'task:read')) {
      return true;
    }
    if (
      hasPermission(user, 'task:read:self') &&
      (t.executorId === user.id || t.ownerId === user.id)
    ) {
      return true;
    }
    return false;
  });

  const byStatus = visibleTasks.reduce((acc, t) => {
    acc[t.status] = (acc[t.status] || 0) + 1;
    return acc;
  }, {});

  const now = Date.now();
  const overdue = visibleTasks.filter(
    (t) => t.dueDate && new Date(t.dueDate).getTime() < now && t.status !== 'done'
  );

  const workloadByUser = visibleTasks.reduce((acc, t) => {
    if (!t.executorId) return acc;
    acc[t.executorId] = (acc[t.executorId] || 0) + 1;
    return acc;
  }, {});

  const durations = visibleTasks
    .filter((t) => t.status === 'done' && t.createdAt && t.completedAt)
    .map((t) => new Date(t.completedAt) - new Date(t.createdAt));
  const avgDurationMs =
    durations.length > 0
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : null;

  return {
    byStatus,
    overdueCount: overdue.length,
    workloadByUser,
    avgDurationMs,
    projectsCount: projects.length,
    tasksCount: visibleTasks.length,
  };
}

const TASK_STATUSES = {
  NEW: 'new',
  IN_PROGRESS: 'in_progress',
  REVIEW: 'review',
  DONE: 'done',
};

const TASK_STATUS_FLOW = {
  [TASK_STATUSES.NEW]: [TASK_STATUSES.IN_PROGRESS],
  [TASK_STATUSES.IN_PROGRESS]: [TASK_STATUSES.REVIEW, TASK_STATUSES.DONE],
  [TASK_STATUSES.REVIEW]: [TASK_STATUSES.IN_PROGRESS, TASK_STATUSES.DONE],
  [TASK_STATUSES.DONE]: [],
};

function validateTaskStatusTransition(oldStatus, newStatus) {
  if (!oldStatus || oldStatus === newStatus) {
    return;
  }
  const allowed = TASK_STATUS_FLOW[oldStatus] || [];
  if (!allowed.includes(newStatus)) {
    throw new Error(
      `Недопустимый переход статуса: ${oldStatus} → ${newStatus}. Допустимы: ${allowed.join(
        ', '
      ) || 'нет'}`
    );
  }
}

const server = http.createServer(async (req, res) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    });
    res.end();
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  if (pathname === '/health') {
    return sendJson(res, 200, { status: 'ok' });
  }

  // SSE for realtime dashboard
  if (pathname === '/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('retry: 5000\n\n');
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // Auth: login
  if (pathname === '/auth/login' && req.method === 'POST') {
    const body = await parseBody(req);
    const { email, password } = body;
    const user = db.getUserByEmailAndPassword(email, password);
    if (!user) {
      return sendJson(res, 401, { error: 'Неверный логин или пароль' });
    }
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, user.id);
    return sendJson(res, 200, {
      token,
      user: { id: user.id, name: user.name, roles: user.roles },
    });
  }

  const currentUser = getUserFromRequest(req);

  // Require auth for further routes
  if (!currentUser) {
    return sendJson(res, 401, { error: 'Требуется авторизация' });
  }

  // Users
  if (pathname === '/users' && req.method === 'GET') {
    if (!hasPermission(currentUser, 'user:read') && !hasPermission(currentUser, '*')) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const users = db.getAllUsers();
    return sendJson(
      res,
      200,
      users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        roles: u.roles,
        active: u.active,
        departmentId: u.departmentId,
      }))
    );
  }

  // Projects
  if (pathname === '/projects' && req.method === 'GET') {
    if (!hasPermission(currentUser, 'project:read') && !hasPermission(currentUser, '*')) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const projects = db.getProjects();
    return sendJson(res, 200, projects);
  }

  if (pathname === '/projects' && req.method === 'POST') {
    if (!hasPermission(currentUser, 'project:write') && !hasPermission(currentUser, '*')) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const body = await parseBody(req);
    const project = {
      id: 'p_' + Date.now(),
      name: body.name,
      customer: body.customer || '',
      status: body.status || 'active',
      priority: body.priority || 'medium',
      deadline: body.deadline || null,
      ownerId: currentUser.id,
      createdAt: new Date().toISOString(),
    };
    db.insertProject(project);
    logEvent('project_created', { projectId: project.id, userId: currentUser.id });
    sendSseEvent({ type: 'project_updated' });
    return sendJson(res, 201, project);
  }

  if (pathname.startsWith('/projects/') && req.method === 'PUT') {
    if (!hasPermission(currentUser, 'project:write') && !hasPermission(currentUser, '*')) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const id = pathname.split('/')[2];
    const body = await parseBody(req);
    const existing =
      typeof db.getProjectById === 'function'
        ? db.getProjectById(id)
        : db.getProjects().find((p) => p.id === id);
    if (!existing) {
      return notFound(res);
    }
    const updated = {
      ...existing,
      name: body.name ?? existing.name,
      customer: body.customer ?? existing.customer,
      status: body.status ?? existing.status,
      priority: body.priority ?? existing.priority,
      deadline: body.deadline ?? existing.deadline,
      ownerId: existing.ownerId ?? currentUser.id,
      createdAt: existing.createdAt,
    };
    db.updateProject(updated);
    logEvent('project_updated', { projectId: updated.id, userId: currentUser.id });
    sendSseEvent({ type: 'project_updated' });
    return sendJson(res, 200, updated);
  }

  // Tasks
  if (pathname === '/tasks' && req.method === 'GET') {
    const tasks = db.getTasks();
    const visible = tasks.filter((t) => {
      if (hasPermission(currentUser, '*') || hasPermission(currentUser, 'task:read')) return true;
      if (
        hasPermission(currentUser, 'task:read:self') &&
        (t.executorId === currentUser.id || t.ownerId === currentUser.id)
      ) {
        return true;
      }
      return false;
    });
    return sendJson(res, 200, visible);
  }

  if (pathname === '/tasks' && req.method === 'POST') {
    if (
      !hasPermission(currentUser, 'task:write') &&
      !hasPermission(currentUser, '*') &&
      !hasPermission(currentUser, 'task:write:self')
    ) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const body = await parseBody(req);
    const task = {
      id: 't_' + Date.now(),
      title: body.title,
      description: body.description || '',
      status: body.status || 'new',
      priority: body.priority || 'medium',
      projectId: body.projectId || null,
      executorId: body.executorId || currentUser.id,
      ownerId: currentUser.id,
      dueDate: body.dueDate || null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };
    db.insertTask(task);
    logEvent('task_created', { taskId: task.id, userId: currentUser.id });
    sendSseEvent({ type: 'task_updated' });
    return sendJson(res, 201, task);
  }

  if (pathname.startsWith('/tasks/') && pathname.endsWith('/comments') && req.method === 'GET') {
    const id = pathname.split('/')[2];
    const task = db.getTaskById(id);
    if (!task) return notFound(res);
    const canSee =
      hasPermission(currentUser, '*') ||
      hasPermission(currentUser, 'task:read') ||
      (hasPermission(currentUser, 'task:read:self') &&
        (task.executorId === currentUser.id || task.ownerId === currentUser.id));
    if (!canSee) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const comments = db.getCommentsByTaskId(id);
    const users = db.getAllUsers();
    const withAuthors = comments.map((c) => ({
      ...c,
      author: users.find((u) => u.id === c.authorId) || null,
    }));
    return sendJson(res, 200, withAuthors);
  }

  if (pathname.startsWith('/tasks/') && pathname.endsWith('/comments') && req.method === 'POST') {
    const id = pathname.split('/')[2];
    const task = db.getTaskById(id);
    if (!task) return notFound(res);
    const canSee =
      hasPermission(currentUser, '*') ||
      hasPermission(currentUser, 'task:read') ||
      (hasPermission(currentUser, 'task:read:self') &&
        (task.executorId === currentUser.id || task.ownerId === currentUser.id));
    if (!canSee) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const body = await parseBody(req);
    if (!body.text || typeof body.text !== 'string' || !body.text.trim()) {
      return sendJson(res, 400, { error: 'Текст комментария обязателен' });
    }
    const comment = {
      id: 'c_' + Date.now() + '_' + Math.random().toString(16).slice(2),
      taskId: id,
      authorId: currentUser.id,
      text: body.text.trim(),
      createdAt: new Date().toISOString(),
    };
    db.insertComment(comment);
    logEvent('comment_created', {
      commentId: comment.id,
      taskId: id,
      projectId: task.projectId || null,
      userId: currentUser.id,
    });
    const author = db.getUserById(currentUser.id);
    return sendJson(res, 201, { ...comment, author });
  }

  if (pathname.startsWith('/tasks/') && req.method === 'PUT') {
    const id = pathname.split('/')[2];
    const body = await parseBody(req);
    const existing = db.getTaskById(id);
    if (!existing) return notFound(res);

    const canEditAny = hasPermission(currentUser, '*') || hasPermission(currentUser, 'task:write');
    const canEditSelf =
      hasPermission(currentUser, 'task:write:self') &&
      (existing.executorId === currentUser.id || existing.ownerId === currentUser.id);

    if (!canEditAny && !canEditSelf) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }

    const nextStatus = body.status ?? existing.status;
    try {
      validateTaskStatusTransition(existing.status, nextStatus);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    const updated = {
      ...existing,
      title: body.title ?? existing.title,
      description: body.description ?? existing.description,
      status: nextStatus,
      priority: body.priority ?? existing.priority,
      executorId: body.executorId ?? existing.executorId,
      projectId: body.projectId ?? existing.projectId,
      dueDate: body.dueDate ?? existing.dueDate,
    };
    if (existing.status !== TASK_STATUSES.DONE && updated.status === TASK_STATUSES.DONE) {
      updated.completedAt = new Date().toISOString();
    }
    db.updateTask(updated);
    logEvent('task_updated', { taskId: updated.id, userId: currentUser.id });
    sendSseEvent({ type: 'task_updated' });
    return sendJson(res, 200, updated);
  }

  // Dashboard
  if (pathname === '/dashboard' && req.method === 'GET') {
    if (!hasPermission(currentUser, 'dashboard:read') && !hasPermission(currentUser, '*')) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const data = computeDashboard(currentUser);
    return sendJson(res, 200, data);
  }

  // Leader: project details with history
  if (pathname.startsWith('/leader/project/') && req.method === 'GET') {
    if (!hasPermission(currentUser, 'dashboard:read') && !hasPermission(currentUser, '*')) {
      return sendJson(res, 403, { error: 'Нет доступа' });
    }
    const id = pathname.split('/')[3];
    const project = db.getProjectById(id);
    if (!project) {
      return notFound(res);
    }
    const allUsers = db.getAllUsers();
    const owner = allUsers.find((u) => u.id === project.ownerId) || null;
    const allTasks = db.getTasks();
    const tasks = allTasks.filter((t) => t.projectId === id);
    const tasksWithPeople = tasks.map((t) => ({
      ...t,
      executor: allUsers.find((u) => u.id === t.executorId) || null,
      owner: allUsers.find((u) => u.id === t.ownerId) || null,
    }));
    const logs = db.getLogs();
    const taskIds = new Set(tasks.map((t) => t.id));
    const history = logs.filter((log) => {
      if (!log.payload) return false;
      if (log.payload.projectId === id) return true;
      if (log.payload.taskId && taskIds.has(log.payload.taskId)) return true;
      return false;
    });
    return sendJson(res, 200, {
      project,
      owner,
      tasks: tasksWithPeople,
      history,
    });
  }

  notFound(res);
});

server.listen(PORT, () => {
  console.log(`CPM backend listening on http://localhost:${PORT}`);
});

