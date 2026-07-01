// src/types/database.ts

// Extended to include HR roles
// Extended to include HR roles and sales_specialist
export type UserRole = "admin" | "sales" | "sales_specialist" | "hr" | "manager" | "engineer" | "team_leader" | "strategist" | "graphic_designer" | "media_buyer" | "custom";

// A "custom" role opts an employee entirely out of the fixed role-based
// access lists scattered across the app — for these users, `permissions`
// (see PERMISSIONS below) is the sole source of truth for what they can see.
export const CUSTOM_ROLE: UserRole = "custom";

// Individually grantable access flags, independent of role. Stored on the
// profile as `permissions` and set per-employee in the Add/Edit Employee form.
export const PERMISSIONS = [
  { key: "clients.view", label: "View Clients" },
  { key: "clients.manage", label: "Manage Clients" },
  { key: "projects.view", label: "View Projects" },
  { key: "projects.manage", label: "Manage Projects" },
  { key: "tasks.manage", label: "Manage Tasks" },
  { key: "leads.view", label: "View Leads" },
  { key: "leads.manage", label: "Manage Leads" },
  { key: "ad_spend.manage", label: "Manage Ad Spend" },
  { key: "contracts.manage", label: "Manage Contracts" },
  { key: "payroll.manage", label: "Manage Payroll" },
  { key: "attendance.manage", label: "Manage Attendance" },
  { key: "team.manage", label: "Manage Team" },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

export type ProjectType =
  | "web_development"
  | "mobile_app"
  | "design"
  | "consulting"
  | "other";

export type ClientPhase =
  | "new_client"
  | "requirements_request"
  | "c_level_pricing_timeline"
  | "brd_creation_saving"
  | "brd_review"
  | "brd_sent_to_client"
  | "client_discussion"
  | "archived"
  | "deal-closed";

export type Gender = 'male' | 'female';

// Extended Profile with HR fields
export interface Profile {
  id: string;
  email: string;
  full_name?: string;
  role: UserRole;
  additional_roles?: UserRole[]; // Multi-role support
  permissions?: PermissionKey[]; // Individually granted access, independent of role
  created_at: string;
  updated_at: string;

  // HR-related fields (optional for backward compatibility)
  department?: string | null;
  position?: string | null;
  phone?: string | null;
  hire_date?: string | null;
  avatar_url?: string | null;
  gender?: Gender | null;

  base_salary?: number | null;
  current_salary?: number | null;

  // Soft Delete fields
  is_active?: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
}


export interface Client {
  id: string;
  name: string;
  type: ProjectType;
  goal?: string;
  project_description?: string;
  assignedUsers?: {
    full_name: string;
    avatar_url?: string | null;
  }[];
  assigned_namess?: string[];
  full_name?: string;
  price?: number;
  timeline?: string;
  status: string;
  phase: ClientPhase;
  assigned_to?: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  phase_updated_at?: string;
  phase_updated_by?: string;
  overleaf_link?: string | null;
  brd_file?: string[] | null;
  proposal_file: string | null;
}

export interface ClientDocument {
  id: string;
  client_id: string;
  file_name: string;
  file_type: string;
  file_url: string;
  document_type?: string;
  uploaded_by?: string;
  created_at: string;
}

export interface ClientComment {
  id: string;
  client_id: string;
  comment: string;
  created_by: string;
  created_at: string;
}

export interface ClientPhaseHistory {
  id: string;
  client_id: string;
  from_phase: ClientPhase | null;
  to_phase: ClientPhase;
  changed_by: string;
  changed_at: string;
  notes?: string;
  action_type?: string;
  field_changed?: string | null;
  old_value?: string | null;
  new_value?: string | null;
}

// ===== NEW: HR/Attendance Types =====

export type AttendanceStatus = 'on_time' | 'late' | 'absent' | 'half_day' | 'incomplete';

export interface AttendanceRecord {
  id: string;
  employee_id: string;
  date: string;
  clock_in: string | null;
  clock_out: string | null;
  total_hours: number;
  status: AttendanceStatus;
  approved: boolean;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  pin_verified: boolean;
  verified_at: string | null;
  reason?: string | null;

  // Joined data (when fetching with employee info)
  employee?: {
    id: string;
    full_name: string;
    email: string;
    role: UserRole;
    department?: string;
    avatar_url?: string | null;
    is_active?: boolean;
  };
}

export interface AdSpend {
  id: string;
  created_at: string;
  platform: string;
  ctr: number | null;
  cpr: number | null;
  roas: number | null;
  results: number | null;
  report_url: string | null;
  start_date?: string;
  end_date?: string;
  created_by: string | null;
  created_by_profile?: Profile; // For joining
}

export interface PayrollDocument {
  id: string;
  employee_id: string;
  month: number;
  year: number;
  base_salary: number;
  transportation_allowance: number;
  bonus: number;
  deductions: number;
  total_amount: number;
  status: 'draft' | 'pending' | 'approved' | 'paid' | 'archived';
  file_url?: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;

  employee?: {
    id: string;
    full_name: string;
    email: string;
    role: UserRole;
    position?: string | null;
    department?: string | null;
  };
}

// ✅ KEEP ONLY THIS ONE - with flexible projects type
export interface GeneratePayrollInput {
  employeeId: string;
  month: number;
  year: number;
  baseSalary: number;
  transportationAllowance?: number;
  bonus?: number;
  deductions?: number;
  payrollType?: "regular" | "project";
  projects?: Array<{ project_name: string; project_description?: string | null }>; // ✅ Flexible type
  payDate?: string;
  pendingPayments?: number;
  bonusDescription?: string;
  performanceNotes?: string[];
}

export interface SalaryRecord {
  id: string;
  employee_id: string;
  month: number;
  year: number;
  base_salary: number;
  allowances: number;
  bonuses: number;
  deductions: number;
  net_salary: number;
  status: 'pending' | 'approved' | 'paid';
  payment_date?: string | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContractDocument {
  id: string;
  employee_id: string;
  contract_type: 'employment_contract' | 'offer_letter';
  start_date: string;
  end_date?: string | null;
  salary: number;
  terms: string;
  file_url?: string | null;
  status: 'draft' | 'pending' | 'signed' | 'active' | 'expired' | 'archived';
  created_by: string;
  created_at: string;
  updated_at: string;

  employee?: {
    id: string;
    full_name: string;
    email: string;
    role: UserRole;
    position?: string | null;
    department?: string | null;
  };
  creator?: {
    id: string;
    full_name: string;
  };
}

// ===== Daily PIN for Attendance =====
export interface DailyAttendancePIN {
  id: string;
  pin_code: string;
  date: string;
  created_at: string;
  expires_at: string;
}

export interface EmployeeProject {
  id: string;
  employee_id: string;
  project_name: string;
  project_description: string;
  start_date: string;
  end_date?: string | null;
  status: 'not_started' | 'in_progress' | 'completed' | 'on_hold';
  project_value?: number;
  completion_percentage: number;
  created_at: string;
  updated_at: string;

  employee?: {
    id: string;
    full_name: string;
    role: UserRole;
  };
}

export interface ProjectEngineer {
  id: string;
  project_id: string;
  engineer_id: string;     // profile id of engineer assigned
  assigned_at: string;     // timestamp for assignment
  role?: string | null;    // optional role in project

  // joined data for convenience
  project?: Project;
  engineer?: Profile;
}

// ===== Projects =====
export interface Project {
  id: string;
  name: string;
  description?: string | null;
  client_id?: string | null; // Link to Client if applicable
  start_date: string;
  end_date?: string | null;
  project_type: ProjectType;
  budget?: number | null;
  status: 'not_started' | 'in_progress' | 'completed' | 'on_hold' | 'archived';
  created_by: string;
  created_at: string;
  updated_at: string;

  // For easier frontend consumption, include array of assigned engineer IDs
  assigned_engineers?: string[]; // new field for assigned engineer IDs

  // Joined Data
  client?: {
    id: string;
    name: string;
  };
  created_by_profile?: {
    id: string;
    full_name: string;
    role: UserRole;
  };
  photo_url?: string | null;
}


export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'archived';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Task {
  id: string;
  project_id: string;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  created_by: string;
  assigned_to: string[];
  due_date?: string | null;
  created_at: string;
  updated_at: string;
  tags?: string[];
  attachments?: { name: string; url: string; type: string }[]; // ✅ Added attachments

  // ✅ Story Points & Verification
  story_points?: number; // 1, 2, 3, 5, 8
  is_verified?: boolean;
  verified_at?: string | null;
  verified_by?: string | null;

  // ✅ Time Tracking
  estimated_hours?: number; // Estimated hours for task
  total_time_spent?: number; // Total seconds spent
  comment_count?: number; // ✅ Added for board view

  // Joined data
  project?: {
    id: string;
    name: string;
    photo_url?: string | null;
    project_type?: ProjectType; // ✅ Added project_type
  };
  created_by_profile?: {
    id: string;
    full_name: string;
    role: string;
  };
  assigned_users?: Array<{
    id: string;
    full_name: string;
    role: string;
    avatar_url?: string | null;
  }>;
}


// ✅ Admin Operations (admin_ops) — same shape as Task but standalone (no project)
export interface AdminOp {
  id: string;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  created_by: string | null;
  assigned_to: string[];
  due_date?: string | null;
  created_at: string;
  updated_at: string;
  tags?: string[];
  attachments?: { name: string; url: string; type: string }[];
  story_points?: number;
  is_verified?: boolean;
  verified_at?: string | null;
  verified_by?: string | null;
  estimated_hours?: number;
  total_time_spent?: number;

  // Joined data
  created_by_profile?: {
    id: string;
    full_name: string;
    role: string;
    avatar_url?: string | null;
  };
  assigned_users?: Array<{
    id: string;
    full_name: string;
    role: string;
    avatar_url?: string | null;
  }>;
}

export interface TaskComment {
  id: string;
  task_id: string;
  user_id: string;
  comment: string;
  created_at: string;
}

export interface TaskHistory {
  id: string;
  task_id: string;
  changed_by: string;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  changed_at: string;
  notes?: string;
}

export interface TaskWorkSession {
  id: string;
  task_id: string;
  user_id: string;
  start_time: string;
  end_time?: string | null;
  duration_seconds?: number | null;
  is_manual: boolean;
  created_at: string;
}


// ===== Employee Documents =====
export type EmployeeDocumentType =
  | 'graduate_certificate'
  | 'military_certificate'
  | 'birth_certificate'
  | 'employment_contract';

export interface EmployeeDocument {
  id: string;
  employee_id: string;
  document_type: EmployeeDocumentType;
  file_name: string;
  file_url: string;
  uploaded_by: string;
  uploaded_at: string;
  notes?: string | null;

  // Joined data
  employee?: {
    id: string;
    full_name: string;
    email: string;
    role: UserRole;
  };
  uploader?: {
    id: string;
    full_name: string;
  };
}


export interface MonthlyWorkSummary {
  project_id: string;
  project_name: string;
  project_description?: string;
  tasks: {
    id: string;
    title: string;
    status: string;
    updated_at: string; // To show when they worked on it
  }[];
  total_points?: number; // ✅ Added
  unverified_points?: number; // ✅ Added
}

// ===== Chat Feature =====

export interface Conversation {
  id: string;
  name?: string | null; // For groups
  photo_url?: string;
  type: 'direct' | 'group';
  created_by: string;
  created_at: string;
  updated_at: string;
  last_message_at?: string;

  // Joined data
  participants?: Participant[];
  last_message?: Message;
}

export interface Participant {
  conversation_id: string;
  user_id: string;
  joined_at: string;
  last_read_at: string;

  // Joined profile
  user?: {
    id: string;
    full_name: string;
    email: string;
    avatar_url?: string | null;
    role: UserRole;
    is_active: boolean; // For online status logic (simplified)
  };
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  created_at: string;
  is_system_message: boolean;

  // Joined sender
  sender?: {
    id: string;
    full_name: string;
    avatar_url?: string | null;
  };
}