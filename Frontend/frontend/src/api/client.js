import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? "",
});

// Attach the JWT (if we have one) to every request automatically.
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("learnmate_token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please log in again.";

// True when the JWT's own `exp` claim is in the past. Lets us recognise an
// expired login even from a backend that answers 403 instead of 401.
function isTokenExpired(token) {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" && payload.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

// An expired login makes every request fail. Rewrite those errors to say so
// (err.sessionExpired, and the message components already read from
// err.response.data.message), and tell App once so it can send the user
// back to the login screen.
api.interceptors.response.use(undefined, (err) => {
  const status = err.response?.status;
  // Login/register failures are about the credentials typed, never an old session.
  const isAuthCall = /\/api\/auth\/(login|register)$/.test(err.config?.url ?? "");
  const sentToken = err.config?.headers?.Authorization;
  const token = localStorage.getItem("learnmate_token");
  const expired =
    !isAuthCall && sentToken && (status === 401 || (status === 403 && token && isTokenExpired(token)));

  if (expired) {
    err.sessionExpired = true;
    err.message = SESSION_EXPIRED_MESSAGE;
    err.response.data = { ...(typeof err.response.data === "object" ? err.response.data : {}), message: SESSION_EXPIRED_MESSAGE };
    if (token) {
      localStorage.removeItem("learnmate_token");
      document.dispatchEvent(new CustomEvent("learnmate:session-expired"));
    }
  }
  return Promise.reject(err);
});

export async function register(username, password, profile = {}) {
  const { data } = await api.post("/api/auth/register", {
    username,
    password,
    email: profile.email || undefined,
    mobile: profile.mobile || undefined,
    gender: profile.gender || undefined,
    address: profile.address || undefined,
    schoolCode: profile.schoolCode || undefined,
    standard: profile.standard || undefined,
    parentConsent: profile.parentConsent === true,
    guardianName: profile.guardianName || undefined,
  });
  return data;
}

// Agreement to the current Privacy Policy and Terms (by a parent, for a student).
export async function giveConsent(guardianName) {
  const { data } = await api.post("/api/auth/me/consent", { agree: true, guardianName: guardianName || undefined });
  return data;
}

// Today's AI question limit: { limit (0 = none), used, remaining }.
export async function getChatLimit() {
  const { data } = await api.get("/api/chat/limit");
  return data;
}

// AI use and estimated cost per school over the last `days` days (admins).
export async function getAiUsage(days = 30, institution) {
  const { data } = await api.get("/api/admin/usage", { params: { days, institution: institution || undefined } });
  return data;
}

// Owner: a school's daily question limit per student (null = default, 0 = none).
export async function setSchoolDailyLimit(id, limit) {
  const { data } = await api.put(`/api/admin/schools/${id}/daily-limit`, { limit });
  return data;
}

export async function login(username, password) {
  const { data } = await api.post("/api/auth/login", { username, password });
  return data;
}

export async function getMe() {
  const { data } = await api.get("/api/auth/me");
  return data;
}

export async function updateMyStandard(standard) {
  const { data } = await api.put("/api/auth/me/standard", { standard });
  return data;
}

// Classes (standards) that have material in the caller's school — TEACHER/ADMIN only.
export async function getChatStandards() {
  const { data } = await api.get("/api/documents/standards");
  return data;
}

export async function sendChatMessage(request) {
  const { data } = await api.post("/api/chat", request);
  return data;
}

// NOTE: the old fetchHistory / getChatHistory / clearChatHistory helpers were
// removed. The backend requires ?sessionId=..., so they always failed with 400.
// Use getSessionHistory(sessionId) and deleteSession(sessionId) below.

export async function changePassword(currentPassword, newPassword) {
  const { data } = await api.put("/api/auth/change-password", {
    currentPassword,
    newPassword,
  });
  // Changing the password logs out every old session, including this one's
  // token, so keep the fresh token the server sends back.
  if (data?.token) localStorage.setItem("learnmate_token", data.token);
}

export async function getChatSessions() {
  const { data } = await api.get("/api/chat/sessions");
  return data;
}

export async function getSessionHistory(sessionId) {
  const { data } = await api.get("/api/chat/history", { params: { sessionId } });
  return data;
}

export async function deleteSession(sessionId) {
  await api.delete("/api/chat/history", { params: { sessionId } });
}

// ---------------------------------------------------------------------------
// Practice quizzes generated in chat ("Quiz me on Biology Chapter 5").
// Only the logged-in student's own attempts are ever returned.
// ---------------------------------------------------------------------------

// List of completed practice quizzes:
// [{ id, topic, difficulty, scorePercent, correctCount, totalQuestions, completedAt }]
export async function getChatQuizResults() {
  const { data } = await api.get("/api/chat-quiz/results");
  return data;
}

// One attempt in full: { summary, results: [{ number, type, questionText,
// optionA-D, correctOption, selectedOption, studentAnswer, verdict, score,
// feedback, whatToReview, explanation, referenceAnswer }] }
export async function getChatQuizResult(id) {
  const { data } = await api.get(`/api/chat-quiz/results/${id}`);
  return data;
}

// Study material the student can pick for a chat quiz, scoped server-side to
// their own school + class: [{ id, name, subject }]. Send the chosen ids as
// `materialIds` with sendChatMessage to build the quiz from just those.
export async function getQuizMaterials(standard) {
  const { data } = await api.get("/api/chat/materials", { params: standard ? { standard } : {} });
  return data;
}

// --- Taking a practice quiz inside chat (powers the ChatQuiz card) ---------

// Loads the quiz card: { id, topic, difficulty, status, questions: [{ number,
// type, questionText, optionA-D }], answers: { "1": "B", ... }, detail }.
// `status` is IN_PROGRESS | COMPLETED | ABANDONED; `detail` (same shape as
// getChatQuizResult) is only present once graded. No correct answers are
// included while the quiz is in progress.
export async function getChatQuizAttempt(id) {
  const { data } = await api.get(`/api/chat-quiz/attempts/${id}`);
  return data;
}

// Autosave. `answers` is the FULL map of the student's current answers,
// e.g. { "1": "B", "6": "my written answer" } — it replaces what was saved.
export async function saveChatQuizAnswers(id, answers) {
  await api.put(`/api/chat-quiz/attempts/${id}/answers`, { answers });
}

// Grades the saved answers and returns the full result (same shape as
// getChatQuizResult). Safe to call twice.
export async function submitChatQuiz(id) {
  const { data } = await api.post(`/api/chat-quiz/attempts/${id}/submit`);
  return data;
}

export async function createQuiz(payload) {
  const { data } = await api.post("/api/quizzes", payload);
  return data;
}

// Phone camera photos are often 4000px+ and over the backend's 5 MB scan
// limit. Re-encode anything large as a JPEG no wider/taller than 2000px —
// still plenty for reading handwriting. Small images and GIFs pass through.
const SCAN_MAX_SIDE = 2000;
const SCAN_MAX_BYTES = 4 * 1024 * 1024;

async function shrinkPhoto(file) {
  if (file.type === "image/gif" || typeof createImageBitmap !== "function") return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file; // let the server report what's wrong with it
  }
  const scale = Math.min(1, SCAN_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= SCAN_MAX_BYTES) {
    bitmap.close?.();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) return file;
  return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
}

// Teacher/Admin only (enforced server-side). Send a photo of handwritten or
// printed exam questions, get back structured MCQs in the same shape the
// Create Quiz form already uses for manualQuestions -- nothing is saved
// server-side by this call.
export async function scanQuizQuestions(imageFile) {
  const formData = new FormData();
  formData.append("image", await shrinkPhoto(imageFile));
  const { data } = await api.post("/api/quizzes/scan", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

export async function getAvailableQuizzes() {
  const { data } = await api.get("/api/quizzes/available");
  return data;
}

// Starts (or resumes) the caller's attempt at a quiz. Creates the
// QuizAttempt server-side on first call so the timer has a fixed
// startedAt/deadline; safe to call again (e.g. on refresh) since the
// backend just returns the same attempt instead of resetting the clock.
export async function startQuiz(quizId) {
  const { data } = await api.post(`/api/quizzes/${quizId}/start`);
  return data;
}

// "Ask LearnMate" about a submitted quiz — scoped strictly to that
// student's own attempt on the backend. `payload` is
// { question, questionId? } (questionId narrows to one question).
export async function askAboutQuiz(quizId, payload) {
  const { data } = await api.post(`/api/quizzes/${quizId}/ask`, payload);
  return data;
}

export async function submitQuiz(quizId, answers) {
  const { data } = await api.post(`/api/quizzes/${quizId}/submit`, { answers });
  return data;
}

export async function getQuizResults(quizId) {
  const { data } = await api.get(`/api/quizzes/${quizId}/results`);
  return data;
}

export async function closeQuiz(quizId) {
  await api.put(`/api/quizzes/${quizId}/close`);
}

// Every quiz the calling admin/teacher created — persisted server-side.
export async function getMyCreatedQuizzes() {
  const { data } = await api.get("/api/quizzes/mine");
  return data;
}

// ADMIN only: every quiz in the system, whoever created it. Each item carries
// the same fields as /mine plus { createdBy, createdByRole, createdAt } so the
// dashboard can show who made a quiz and when. See BACKEND_NOTES.md.
export async function getAllQuizzes() {
  const { data } = await api.get("/api/quizzes/all");
  return data;
}

// Live leaderboard for a quiz. Students need to have submitted it first.
export async function getQuizLeaderboard(quizId) {
  const { data } = await api.get(`/api/quizzes/${quizId}/leaderboard`);
  return data;
}

// Every quiz the calling student has submitted, with marks + date.
export async function getMyResults() {
  const { data } = await api.get("/api/quizzes/my-results");
  return data;
}

// Full per-question review of the caller's own submitted attempt.
export async function getMyAttemptDetail(quizId) {
  const { data } = await api.get(`/api/quizzes/${quizId}/my-attempt`);
  return data;
}

export async function listUsers() {
  const { data } = await api.get("/api/admin/users");
  return data;
}

// The signed-in student's notifications ("New quiz: …", "New game: …"):
// { unreadCount, items: [{ id, type: "QUIZ" | "GAME", title, message, link, createdAt, read }] }
export async function getNotifications() {
  const { data } = await api.get("/api/notifications");
  return data;
}

export async function markNotificationRead(id) {
  await api.post(`/api/notifications/${id}/read`);
}

export async function markAllNotificationsRead() {
  await api.post("/api/notifications/read-all");
}

// Class reports (TEACHER/ADMIN; scoped server-side to the caller's school).
// [{ standard, studentCount }]
export async function getReportClasses() {
  const { data } = await api.get("/api/reports/classes");
  return data;
}

// { institution, standard, from, to, generatedAt, classAveragePercent,
//   quizzes: [{ id, title, subject, createdAt }],
//   students: [{ username, email, quizScores: { [quizId]: { score, total, percent, submittedAt } },
//               quizzesTaken, averagePercent, practiceQuizzes, practiceAveragePercent,
//               gameStars, gameRounds, lastActive }] }
// `from`/`to` are optional "YYYY-MM-DD" dates.
export async function getClassReport({ standard, from, to }) {
  const { data } = await api.get("/api/reports/class", { params: { standard, from, to } });
  return data;
}

// Weekly (Monday-Sunday) or monthly toppers for a class. `date` ("YYYY-MM-DD")
// picks the week/month; default is the current one. Returns
// { period, start, end, quizzesSet, toppers: [{ rank, username, fullName, averagePercent, quizzesTaken }] }
export async function getToppers({ standard, period, date }) {
  const { data } = await api.get("/api/reports/toppers", { params: { standard, period, date } });
  return data;
}

// The signed-in student's medals and their class's toppers:
// { standard, gold, silver, bronze, medals: [{ quizId, title, subject, rank, percent, participants, date }],
//   thisWeek, lastWeek, thisMonth }  (each toppers object is shaped like getToppers()).
export async function getMyAchievements() {
  const { data } = await api.get("/api/me/achievements");
  return data;
}

// TEACHER/ADMIN: students of a class with no activity for `days` days.
// { standard, days, quizzesSet, classSize, students: [{ username, fullName, mobile, lastActive, missedQuizzes }] }
export async function getInactiveStudents({ standard, days = 7 }) {
  const { data } = await api.get("/api/reports/inactive", { params: { standard, days } });
  return data;
}

// ADMIN: year-end promotion. Plan: { institution, passedOutLabel, last: { batchId, at, doneBy, moved, undone } | null,
//   classes: [{ standard, studentCount, suggestedTarget, students: [{ username, fullName }] }] }
export async function getPromotionPlan() {
  const { data } = await api.get("/api/admin/promotion");
  return data;
}

// targets: { "9": "10", "10": "Passed out 2027" }; holdBack: usernames who keep their class.
export async function promoteClasses(targets, holdBack) {
  const { data } = await api.post("/api/admin/promotion", { targets, holdBack });
  return data;
}

export async function undoPromotion() {
  const { data } = await api.post("/api/admin/promotion/undo");
  return data;
}

// ADMIN only: customer schools and their sign-up codes.
// [{ id, name, joinCode, active, createdAt, memberCount }]
export async function listSchools() {
  const { data } = await api.get("/api/admin/schools");
  return data;
}

export async function createSchool(name) {
  const { data } = await api.post("/api/admin/schools", { name });
  return data;
}

// Issues a new join code; the old one stops working immediately.
export async function regenerateSchoolCode(id) {
  const { data } = await api.post(`/api/admin/schools/${id}/regenerate-code`);
  return data;
}

// Inactive schools keep their data but accept no new sign-ups.
export async function setSchoolActive(id, active) {
  const { data } = await api.put(`/api/admin/schools/${id}/active`, { active });
  return data;
}

// Owner only: make an admin an owner (every school) or a school's own admin.
export async function setUserOwner(username, owner) {
  const { data } = await api.put(`/api/admin/users/${encodeURIComponent(username)}/owner`, { owner });
  return data;
}

// Owner only: last day a trial school can use LearnMate ("2026-11-19"), or null to remove the limit.
export async function setSchoolAccessEnds(id, date) {
  const { data } = await api.put(`/api/admin/schools/${id}/access-ends`, { date: date || null });
  return data;
}

// ADMIN only: create student accounts from an Excel (.xlsx/.xls) or CSV
// class list. With dryRun (the default) nothing is saved: the result lists
// each row and any problems. Pass dryRun=false to create them; nothing is
// created unless every row is valid. Returns
// { dryRun, created, institution, rows: [{ row, fullName, username, standard,
//   email, mobile, password, usernameGenerated, passwordGenerated }],
//   errors: [{ row, message }] } (password only for generated ones, after a real import).
export async function importStudents(file, { dryRun = true, institution } = {}) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("dryRun", String(dryRun));
  if (institution) formData.append("institution", institution);
  const { data } = await api.post("/api/admin/users/import", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return data;
}

export async function listInstitutions() {
  const { data } = await api.get("/api/admin/institutions");
  return data;
}

export async function updateUserRole(username, role) {
  const { data } = await api.put(`/api/admin/users/${username}/role`, { role });
  return data;
}

export async function updateUserProfile(
  username,
  { institution, standard, email, mobile, gender, address, fullName } = {}
) {
  const body = {};
  if (fullName !== undefined) body.fullName = fullName;
  if (institution !== undefined) body.institution = institution;
  if (standard !== undefined) body.standard = standard;
  if (email !== undefined) body.email = email;
  if (mobile !== undefined) body.mobile = mobile;
  if (gender !== undefined) body.gender = gender;
  if (address !== undefined) body.address = address;
  const { data } = await api.put(`/api/admin/users/${username}/profile`, body);
  return data;
}

export async function resetUserPassword(username, newPassword) {
  const { data } = await api.put(`/api/admin/users/${username}/reset-password`, { newPassword });
  return data;
}

export async function deleteUser(username) {
  await api.delete(`/api/admin/users/${username}`);
}

export async function setUserLocked(username, locked) {
  const { data } = await api.put(`/api/admin/users/${username}/lock`, { locked });
  return data;
}

// Progress for every game (currently MATH and WORDS) for the logged-in
// student — level unlocked, stars, streak, etc. Powers GamesDashboard and
// lets MathGame/WordGame resume at the right level.
export async function getGameProgress() {
  const { data } = await api.get("/api/games/progress");
  return data;
}

// Call once a level ends (win or lose). `payload` is:
// { gameType: "MATH" | "WORDS", level, won, score, stars, correctCount, totalCount }
export async function completeGameLevel(payload) {
  const { data } = await api.post("/api/games/complete", payload);
  return data;
}

// Institute-wide leaderboard for one game ("MATH" | "WORDS"), ranked by
// total stars (ties broken by total points). Scoped server-side to
// students who share the caller's institution.
export async function getGameLeaderboard(gameType) {
  const { data } = await api.get(`/api/games/${gameType}/leaderboard`);
  return data;
}
// ---------------------------------------------------------------- messages
// Students and staff of a school messaging each other (rules on the server).

// People I can start a conversation with: [{ username, fullName, role, standard }]
export async function getMessageContacts() {
  const { data } = await api.get("/api/messages/contacts");
  return data;
}

// [{ username, fullName, role, standard, lastMessage, lastFrom, lastAt, unread }], most recent first.
export async function getConversations() {
  const { data } = await api.get("/api/messages/conversations");
  return data;
}

export async function getUnreadMessageCount() {
  const { data } = await api.get("/api/messages/unread-count");
  return data.count;
}

// Messages with someone after message id `after` (0 = all); marks theirs as read.
// [{ id, from, to, body, createdAt, readAt }]
export async function getThread(username, after = 0) {
  const { data } = await api.get(`/api/messages/with/${encodeURIComponent(username)}`, { params: { after } });
  return data;
}

export async function sendMessage(username, body) {
  const { data } = await api.post(`/api/messages/with/${encodeURIComponent(username)}`, { body });
  return data;
}

// ADMIN: a school's conversations ([{ a, b, lastMessage, lastFrom, lastAt, messageCount }]) and one of them.
// The owner passes `institution`; a school admin always gets their own school.
export async function getSchoolConversations(institution) {
  const { data } = await api.get("/api/messages/school", { params: institution ? { institution } : {} });
  return data;
}

export async function getSchoolThread(a, b, institution) {
  const { data } = await api.get("/api/messages/school/thread", {
    params: institution ? { a, b, institution } : { a, b },
  });
  return data;
}

// ---------------------------------------------------------------- weak chapters
// level: "WEAK" (under 50%), "PRACTISE" (50-69%) or "STRONG".

// My chapters, weakest first: [{ chapter, book, quizzes, averagePercent, latestPercent, lastAt, level }]
export async function getMyWeakChapters() {
  const { data } = await api.get("/api/me/weak-chapters");
  return data;
}

// TEACHER/ADMIN: { standard, chapters: [{ chapter, book, students, averagePercent, weakStudents: [...] }],
//                  students: [{ username, fullName, chapters: [...] }] }
export async function getClassWeakChapters(standard, institution) {
  const { data } = await api.get("/api/reports/weak-chapters", {
    params: institution ? { standard, institution } : { standard },
  });
  return data;
}

// TEACHER/ADMIN: chapters of a class's books for the create-quiz form: [{ id, chapter, book, subject }]
export async function getQuizChapters(standard, institution) {
  const { data } = await api.get("/api/quizzes/chapters", {
    params: institution ? { standard, institution } : { standard },
  });
  return data;
}

// ---------------------------------------------------------------- picture-book stories

export async function getStorySettings() {
  const { data } = await api.get("/api/stories/settings");
  return data;
}

export async function listStories(institution) {
  const { data } = await api.get("/api/stories", { params: { institution: institution || undefined } });
  return data;
}

export async function createStory(story) {
  const { data } = await api.post("/api/stories", story);
  return data;
}

export async function getStory(id) {
  const { data } = await api.get(`/api/stories/${id}`);
  return data;
}

export async function editStoryPage(id, pageNo, changes) {
  const { data } = await api.put(`/api/stories/${id}/pages/${pageNo}`, changes);
  return data;
}

export async function redrawStoryPage(id, pageNo, scene) {
  const { data } = await api.post(`/api/stories/${id}/pages/${pageNo}/redraw`, { scene: scene || undefined });
  return data;
}

export async function setStoryPublished(id, published) {
  const { data } = await api.post(`/api/stories/${id}/${published ? "publish" : "unpublish"}`);
  return data;
}

export async function deleteStory(id) {
  const { data } = await api.delete(`/api/stories/${id}`);
  return data;
}

// A page's picture as an object URL (pictures need the login token, so <img src> can't fetch them directly).
export async function storyPictureUrl(id, pageNo) {
  const { data } = await api.get(`/api/stories/${id}/pages/${pageNo}/image`, { responseType: "blob" });
  return URL.createObjectURL(data);
}
