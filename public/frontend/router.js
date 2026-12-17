import { state, main } from './core/state.js';
import { $, esc } from './core/dom.js';
import { refreshData } from './core/api.js';
// Keep these route names and render exports stable when swapping a module.
export const routes = {
  teacherSubmissions:{title:'Nộp ảnh hộ học sinh',load:()=>import('./modules/teacher-submissions.js'),entry:'renderTeacherSubmissions'},
  insights:{title:'Phân tích & hỗ trợ',load:()=>import('./modules/teaching-insights.js'),entry:'renderTeachingInsights'},
  account:{title:'Tài khoản',load:()=>import('./modules/account.js'),entry:'renderAccount'},
  reports:{title:'Báo cáo chấm tự động',load:()=>import('./modules/reports.js'),entry:'renderReports'},
  delivery:{title:'Giao bài',load:()=>import('./modules/delivery.js'),entry:'renderDelivery'},
  savedAssignments:{title:'Đề đã lưu',load:()=>import('./modules/saved-assignments.js'),entry:'renderSavedAssignments'},
  aiLab:{title:'Prompt và nhật ký AI',load:()=>import('./modules/ai-lab.js'),entry:'renderAiLab'},
  dashboard: {
    title: 'Tổng quan',
    load: () => import('./modules/dashboard.js'),
    entry: 'renderDashboard',
  },
  students: {
    title: 'Lớp học',
    load: () => import('./modules/classroom.js'),
    entry: 'renderStudents',
  },
  skills: {
    title: 'Tiêu chí nền',
    load: () => import('./modules/skills.js'),
    entry: 'renderSkills',
  },
  assignments: {
    title: 'Bài tập và hướng dẫn',
    load: () => import('./modules/assignments.js'),
    entry: 'renderAssignments',
  },
  learn: { title: 'Học tiếp', load: () => import('./modules/learning.js'), entry: 'renderLearn' },
  submissions: {
    title: 'Bài của em',
    load: () => import('./modules/learning.js'),
    entry: 'renderSubmissions',
  },
  reviews: {
    title: 'Chấm bài',
    load: () => import('./modules/grading.js'),
    entry: 'renderReviews',
  },
  profiles: {
    title: 'Hồ sơ học tập',
    load: () => import('./modules/profiles.js'),
    entry: 'renderProfiles',
  },
  settings: {
    title: 'Cài đặt và dữ liệu',
    load: () => import('./modules/settings.js'),
    entry: 'renderSettings',
  },
};
export async function renderRoute() {
  if (!state.user) {
    return (await import('./modules/auth.js')).renderLogin();
  }
  if (!routes[state.route])
    state.route =
      state.user.role === 'teacher'
        ? 'dashboard'
        : state.user.role === 'student'
          ? 'learn'
          : 'reviews';
  const route = routes[state.route],
    routeId = state.route;
  try {
    const module = await route.load();
    if (state.route !== routeId) return;
    if (typeof module[route.entry] !== 'function')
      throw new Error('Thiếu hàm ' + route.entry + ' trong mô-đun.');
    await module[route.entry]();
  } catch (error) {
    main.innerHTML =
      '<section class="panel"><h1>Chưa mở được ' +
      esc(route.title) +
      '</h1><p>' +
      esc(error.message) +
      '</p><p>Các dữ liệu đã lưu vẫn được giữ. Nếu vừa thay tệp, hãy tải lại trang. Bạn có thể mở chức năng khác từ thanh điều hướng.</p><button class="btn primary" id="retry-view">Tải lại trang</button></section>';
    $('#retry-view').onclick = () => location.reload();
  }
}
