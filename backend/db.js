const path = require('path');
const Database = require('better-sqlite3');

const DB_PATH = path.join(__dirname, 'cpm.sqlite');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    permissions TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    roles TEXT NOT NULL,
    department_id TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    customer TEXT,
    status TEXT,
    priority TEXT,
    deadline TEXT,
    owner_id TEXT,
    created_at TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT,
    priority TEXT,
    project_id TEXT,
    executor_id TEXT,
    owner_id TEXT,
    due_date TEXT,
    created_at TEXT,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS logs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    payload TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS task_comments (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

function rowToRole(row) {
  return {
    id: row.id,
    name: row.name,
    permissions: JSON.parse(row.permissions),
  };
}

function rowToUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    password: row.password,
    roles: JSON.parse(row.roles),
    departmentId: row.department_id,
    active: !!row.active,
  };
}

function rowToProject(row) {
  return {
    id: row.id,
    name: row.name,
    customer: row.customer,
    status: row.status,
    priority: row.priority,
    deadline: row.deadline,
    ownerId: row.owner_id,
    createdAt: row.created_at,
  };
}

function rowToTask(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    projectId: row.project_id,
    executorId: row.executor_id,
    ownerId: row.owner_id,
    dueDate: row.due_date,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function seedIfEmpty() {
  const rolesCount = db.prepare('SELECT COUNT(*) as c FROM roles').get().c;
  if (rolesCount === 0) {
    const insertRole = db.prepare(
      'INSERT INTO roles (id, name, permissions) VALUES (@id, @name, @permissions)'
    );
    const roles = [
      {
        id: 'leader',
        name: 'Руководитель',
        permissions: JSON.stringify(['*']),
      },
      {
        id: 'manager',
        name: 'Менеджер проекта',
        permissions: JSON.stringify([
          'project:read',
          'project:write',
          'task:read',
          'task:write',
          'user:read',
          'dashboard:read',
        ]),
      },
      {
        id: 'executor',
        name: 'Исполнитель',
        permissions: JSON.stringify(['task:read:self', 'task:write:self']),
      },
      {
        id: 'observer',
        name: 'Наблюдатель',
        permissions: JSON.stringify(['project:read', 'task:read']),
      },
    ];
    const tx = db.transaction(() => {
      roles.forEach((r) => insertRole.run(r));
    });
    tx();
  }

  const usersCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (usersCount === 0) {
    const insertUser = db.prepare(
      'INSERT INTO users (id, name, email, password, roles, department_id, active) VALUES (@id, @name, @email, @password, @roles, @department_id, @active)'
    );
    const users = [
      {
        id: 'u1',
        name: 'Администратор',
        email: 'admin@cpm.local',
        password: 'admin',
        roles: JSON.stringify(['leader']),
        department_id: 'dep1',
        active: 1,
      },
      {
        id: 'u2',
        name: 'Менеджер проекта',
        email: 'manager@cpm.local',
        password: 'manager',
        roles: JSON.stringify(['manager']),
        department_id: 'dep1',
        active: 1,
      },
      {
        id: 'u3',
        name: 'Исполнитель',
        email: 'executor@cpm.local',
        password: 'executor',
        roles: JSON.stringify(['executor']),
        department_id: 'dep1',
        active: 1,
      },
    ];
    const tx = db.transaction(() => {
      users.forEach((u) => insertUser.run(u));
    });
    tx();
  }
}

seedIfEmpty();

// Public API

function getAllRoles() {
  const rows = db.prepare('SELECT * FROM roles').all();
  return rows.map(rowToRole);
}

function getAllUsers() {
  const rows = db.prepare('SELECT * FROM users').all();
  return rows.map(rowToUser);
}

function getUserById(id) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return row ? rowToUser(row) : null;
}

function getUserByEmailAndPassword(email, password) {
  const row = db
    .prepare('SELECT * FROM users WHERE email = ? AND password = ? AND active = 1')
    .get(email, password);
  return row ? rowToUser(row) : null;
}

function getProjects() {
  const rows = db.prepare('SELECT * FROM projects').all();
  return rows.map(rowToProject);
}

function getProjectById(id) {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  return row ? rowToProject(row) : null;
}

function insertProject(project) {
  db.prepare(
    `INSERT INTO projects
     (id, name, customer, status, priority, deadline, owner_id, created_at)
     VALUES (@id, @name, @customer, @status, @priority, @deadline, @ownerId, @createdAt)`
  ).run(project);
}

function updateProject(project) {
  db.prepare(
    `UPDATE projects SET
       name = @name,
       customer = @customer,
       status = @status,
       priority = @priority,
       deadline = @deadline,
       owner_id = @ownerId,
       created_at = @createdAt
     WHERE id = @id`
  ).run(project);
}

function getTasks() {
  const rows = db.prepare('SELECT * FROM tasks').all();
  return rows.map(rowToTask);
}

function getTaskById(id) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  return row ? rowToTask(row) : null;
}

function insertTask(task) {
  db.prepare(
    `INSERT INTO tasks
     (id, title, description, status, priority, project_id, executor_id, owner_id, due_date, created_at, completed_at)
     VALUES
     (@id, @title, @description, @status, @priority, @projectId, @executorId, @ownerId, @dueDate, @createdAt, @completedAt)`
  ).run(task);
}

function updateTask(task) {
  db.prepare(
    `UPDATE tasks SET
       title = @title,
       description = @description,
       status = @status,
       priority = @priority,
       project_id = @projectId,
       executor_id = @executorId,
       owner_id = @ownerId,
       due_date = @dueDate,
       created_at = @createdAt,
       completed_at = @completedAt
     WHERE id = @id`
  ).run(task);
}

function insertLog(type, payload) {
  const log = {
    id: 'log_' + Date.now() + '_' + Math.random().toString(16).slice(2),
    type,
    payload: JSON.stringify(payload),
    created_at: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO logs (id, type, payload, created_at) VALUES (@id, @type, @payload, @created_at)'
  ).run(log);
}

function getLogs() {
  const rows = db.prepare('SELECT * FROM logs ORDER BY created_at ASC').all();
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    payload: row.payload ? JSON.parse(row.payload) : null,
    createdAt: row.created_at,
  }));
}

function getCommentsByTaskId(taskId) {
  const rows = db
    .prepare('SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at ASC')
    .all(taskId);
  return rows.map((row) => ({
    id: row.id,
    taskId: row.task_id,
    authorId: row.author_id,
    text: row.text,
    createdAt: row.created_at,
  }));
}

function insertComment(comment) {
  db.prepare(
    `INSERT INTO task_comments (id, task_id, author_id, text, created_at)
     VALUES (@id, @taskId, @authorId, @text, @createdAt)`
  ).run(comment);
}

module.exports = {
  getAllRoles,
  getAllUsers,
  getUserById,
  getUserByEmailAndPassword,
  getProjects,
  getProjectById,
  insertProject,
  updateProject,
  getTasks,
  getTaskById,
  insertTask,
  updateTask,
  insertLog,
  getLogs,
  getCommentsByTaskId,
  insertComment,
};

