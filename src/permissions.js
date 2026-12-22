// Team permissions: the permission keys, the three built-in roles, and which
// permission each MCP tool needs. Pure data and checks, no storage.
//
// Controlling a session (sessions.control) is administrator-level on a
// full-control session: file transfers there run as SYSTEM and screen control
// can click Yes on a UAC prompt. There is no separate SYSTEM permission.

export const PERMISSIONS = Object.freeze([
  'members.manage',
  'roles.manage',
  'audit.view',
  'devices.view',
  'devices.manage',
  'fields.manage',
  'sessions.create',
  'sessions.view',
  'sessions.control',
  'sessions.end',
  'sessions.unattended',
  'rules.manage',
  // Export and erase what the relay holds about one PC (src/device-data.js). Only admins hold it by default:
  // it can delete the record of a technician's own work.
  'data.manage',
  // See the pictures a saved-PC session kept (keep_pictures_days, src/session.js). Only admins hold it by default: a
  // kept picture shows a customer's screen to someone who was not on the session.
  'pictures.view',
]);

export const ADMIN_ROLE = 'admin';

// sessions.unattended: connect to a saved PC without asking the person at it,
// and switch a PC to "any time". It is the one sessions.* key that open mode
// never grants, so it is named here and not left to the prefix rule below.
export const UNATTENDED_PERMISSION = 'sessions.unattended';

// What any Access caller holds while the workspace has no members: the session
// tools, as before teams existed. Changing the team is not among them, and
// neither is connecting to a saved PC without asking.
export const OPEN_PERMISSIONS = Object.freeze(PERMISSIONS.filter((key) => key.startsWith('sessions.') && key !== UNATTENDED_PERMISSION));

// Built-in roles. admin is fixed. technician and viewer are defaults a
// workspace can edit, or delete while no member holds them.
export const BUILTIN_ROLES = Object.freeze({
  admin: Object.freeze({ name: 'Admin', permissions: PERMISSIONS }),
  technician: Object.freeze({
    name: 'Technician',
    permissions: Object.freeze(['devices.view', 'devices.manage', 'sessions.create', 'sessions.view', 'sessions.control', 'sessions.end']),
  }),
  viewer: Object.freeze({ name: 'Viewer', permissions: Object.freeze(['audit.view', 'devices.view', 'sessions.view']) }),
});

// Permissions that need a second factor when the caller is signed in as
// themselves in a browser, or through OAuth consent: controlling a session,
// managing the team, managing saved PCs and custom fields, connecting to a
// PC without asking the person at it, and changing the team's rules. A role that
// holds any of them makes its members enrol an authenticator (factorRequired
// in src/auth.js), and the browser sign-in and the OAuth consent page ask for a
// code before they act on that role. Access logins and service tokens are
// exempt: this is a rule for the sign-in layer (src/auth.js). That includes
// devices.manage and fields.manage, so a person whose role holds either must
// enrol an authenticator: the technician app reaches the team API for saved PCs
// with its OAuth sign-in, and that sign-in has to carry the factor. Saving rules
// and erasing a PC's records (data.manage) ask for more, on every path: a fresh
// code in the request itself (src/api.js). Seeing kept pictures (pictures.view) is
// here because it shows a customer's screen, as controlling a session does.
export const FACTOR_PERMISSIONS = Object.freeze(['sessions.control', 'members.manage', 'roles.manage', 'devices.manage', 'fields.manage', UNATTENDED_PERMISSION, 'rules.manage', 'data.manage', 'pictures.view']);
export const needsSecondFactor = (permission) => FACTOR_PERMISSIONS.includes(permission);

export const ROLE_ID_RE = /^[a-z0-9-]{1,40}$/;

export const isPermission = (key) => typeof key === 'string' && PERMISSIONS.includes(key);
export const isBuiltinRole = (id) => Object.hasOwn(BUILTIN_ROLES, id);

// A role's permission list from the request body: known keys only, no repeats,
// in the canonical order. Throws on anything else.
export function normalizePermissions(list) {
  if (!Array.isArray(list)) throw new Error('permissions must be a list of permission keys');
  for (const key of list) {
    if (!isPermission(key)) throw new Error(`unknown permission: ${String(key).slice(0, 60)}`);
  }
  return PERMISSIONS.filter((key) => list.includes(key));
}

// Every tool the MCP endpoint offers, and the permission it needs. A tool that
// is not here is refused, and test/workspace.test.js fails for any tool from
// listTools() that is missing.
const TOOL_PERMISSIONS = Object.freeze({
  session_create: 'sessions.create',
  session_list: 'sessions.view',
  session_status: 'sessions.view',
  session_end: 'sessions.end',
  run: 'sessions.control',
  put_file: 'sessions.control',
  get_file: 'sessions.control',
  // The tools the team's rules govern: each acts on the PC, so each takes sessions.control. What the rules allow
  // is decided by the Session, per action (src/rules.js).
  restart_pc: 'sessions.control',
  shutdown_pc: 'sessions.control',
  list_programs: 'sessions.control',
  install_program: 'sessions.control',
  uninstall_program: 'sessions.control',
  close_program: 'sessions.control',
  screenshot: 'sessions.control',
  click: 'sessions.control',
  move_mouse: 'sessions.control',
  drag: 'sessions.control',
  scroll: 'sessions.control',
  type_text: 'sessions.control',
  press_key: 'sessions.control',
  wait: 'sessions.control',
  zoom: 'sessions.control',
  ui_tree: 'sessions.control',
  ui_act: 'sessions.control',
  block_input: 'sessions.control',
  send_sas: 'sessions.control',
  type_secret: 'sessions.control',
  request_full_control: 'sessions.control',
  // Listing saved PCs reads the team's records. Connecting needs sessions.control;
  // connecting without asking, and taking over, check sessions.unattended inside
  // the tool and again when the claim commits.
  device_list: 'devices.view',
  device_connect: 'sessions.control',
  // The team tools: who is on a session, handing it over, and the escalation queue. Each acts on a
  // live session or hands one to a colleague, so each takes sessions.control. They are for members only
  // (never open mode), and the access rule for watching and driving is checked inside them
  // (src/session-people.js).
  people_list: 'sessions.control',
  session_participants: 'sessions.control',
  session_handover: 'sessions.control',
  escalation: 'sessions.control',
  // The built-in agent. Starting and controlling a task act on a PC, so they take
  // sessions.control; reading one takes sessions.view. All three are for members only,
  // never open mode (src/app.js), and team settings are never a tool.
  agent_start: 'sessions.control',
  agent_status: 'sessions.view',
  agent_control: 'sessions.control',
});

// The permission a tool call needs, or null for a tool this table does not know.
export function permissionForTool(name) {
  return typeof name === 'string' && Object.hasOwn(TOOL_PERMISSIONS, name) ? TOOL_PERMISSIONS[name] : null;
}
