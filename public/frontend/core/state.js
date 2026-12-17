// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { $ } from './dom.js';

export const state = {
  user: null,
  status: {},
  data: { skills: [], assignments: [], students: [], submissions: [], raters: [], settings: {} },
  route: 'dashboard',
  loginRole: 'teacher',
  selectedAssignment: null,
  selectedSubmission: null,
  selectedStudent: null,
  editingAssignment: null,
  editingSkill: null,
  profile: null,
  workDrafts: {},
  formDrafts: {},
  reviewDrafts: {},
  reviewSeconds: {},
  hintViews: {},
  newCode: null,
  rated: new Set(),
  busy: false,
  lastActivity: Date.now(),
};

export const main = $('#main');

export const conditions = {
  usual: 'A · Cách học hiện hành',
  standard: 'B · AI hỗ trợ chung',
  personalized: 'C · AI cá nhân hóa',
};

export const statusNames = {
  queued: 'Đã lưu · chờ xử lý',
  ai_error: 'AI chưa xử lý được',
  needs_review: 'Cần giáo viên xem',
  feedback_ready: 'Đã có phản hồi luyện tập',
  awaiting_teacher: 'Chờ giáo viên',
  finalized: 'Giáo viên đã xác nhận',
  blind_review: 'Chấm độc lập',
};

export const stages = {
  practice: 'Luyện tập',
  pre: 'Trước can thiệp',
  post: 'Sau can thiệp',
  delayed: 'Kiểm tra trì hoãn',
};

export const roles = { teacher: 'Giáo viên', student: 'Học sinh', rater: 'Người chấm độc lập' };
