// Admin dashboard logic: sign in, list questions, add, edit, publish/unpublish.
// Everything goes through the database's own rules: a session that is not an
// admin gets an empty list, because row level security on `questions` only lets
// admins read or write the table.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const { url, key } = window.ADMIN_CONFIG;
const supabase = createClient(url, key, { auth: { persistSession: true } });

const el = (id) => document.getElementById(id);
const loginView = el('login-view');
const appView = el('app-view');
const tbody = el('questions').querySelector('tbody');

let categories = [];
let questions = [];
let isAdmin = false;

// The list is paged: the old build asked for 500 rows and printed that as the
// total, so with more than 500 questions the rest were invisible.
const PAGE_SIZE = 100;
let page = 0;
let totalCount = 0;

const STATUS_LABEL = {
  published: 'منشور',
  draft: 'مسودة',
  reviewed: 'مراجَع',
  retired: 'مسحوب',
};

const DIFFICULTY_LABEL = { easy: 'سهل', medium: 'متوسط', hard: 'صعب' };

function showError(target, message) {
  const node = el(target);
  node.textContent = message;
  node.hidden = !message;
}

// ---------------------------------------------------------------- auth ------
async function checkAdmin() {
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData?.session?.user;
  if (!user) return false;

  const { data, error } = await supabase
    .from('profiles')
    .select('role, display_name')
    .eq('id', user.id)
    .maybeSingle();

  if (error || !data || data.role !== 'admin') {
    await supabase.auth.signOut();
    showError('login-error', 'الحساب ده مش مدير. اطلب صلاحية المدير من صاحب التطبيق.');
    return false;
  }
  el('whoami').textContent = `— ${user.email}`;
  return true;
}

async function boot() {
  isAdmin = await checkAdmin();
  if (!isAdmin) {
    loginView.hidden = false;
    appView.hidden = true;
    return;
  }
  loginView.hidden = true;
  appView.hidden = false;
  await loadCategories();
  await loadQuestions();
}

el('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('login-error', '');
  el('login-button').disabled = true;
  const { error } = await supabase.auth.signInWithPassword({
    email: el('email').value.trim(),
    password: el('password').value,
  });
  el('login-button').disabled = false;
  if (error) {
    showError('login-error', 'الدخول فشل: تأكد من البريد وكلمة السر.');
    return;
  }
  el('password').value = '';
  await boot();
});

el('signout').addEventListener('click', async () => {
  await supabase.auth.signOut();
  location.reload();
});

// ------------------------------------------------------------- loading ------
async function loadCategories() {
  const { data, error } = await supabase
    .from('categories')
    .select('id, name_ar, sort_order')
    .order('sort_order');
  if (error) {
    showError('list-error', `مش قادرين نحمّل المجالات: ${error.message}`);
    return;
  }
  categories = data ?? [];
  const filter = el('filter-category');
  const form = el('f-category');
  filter.innerHTML = '<option value="">كل المجالات</option>';
  form.innerHTML = '';
  for (const category of categories) {
    filter.insertAdjacentHTML(
      'beforeend',
      `<option value="${category.id}">${category.name_ar}</option>`,
    );
    form.insertAdjacentHTML(
      'beforeend',
      `<option value="${category.id}">${category.name_ar}</option>`,
    );
  }
}

async function loadQuestions() {
  showError('list-error', '');
  const search = el('search').value.trim();
  const category = el('filter-category').value;
  const status = el('filter-status').value;

  let query = supabase
    .from('questions')
    .select('id, category_id, prompt, difficulty, status, source_name, source_url, licence, options, correct_index, explanation, age_band', { count: 'exact' })
    .order('category_id')
    .order('id')
    .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);

  if (category) query = query.eq('category_id', category);
  if (status) query = query.eq('status', status);
  if (search) query = query.ilike('prompt', `%${search}%`);

  const { data, error, count } = await query;
  if (error) {
    showError('list-error', `مش قادرين نقرا الأسئلة: ${error.message}`);
    return;
  }
  questions = data ?? [];
  totalCount = count ?? questions.length;

  // Filters can shrink the list under the current page; come back to the last
  // page that still has rows instead of showing an empty table.
  if (totalCount > 0 && page * PAGE_SIZE >= totalCount) {
    page = Math.max(0, Math.ceil(totalCount / PAGE_SIZE) - 1);
    return loadQuestions();
  }
  renderQuestions();
}

function renderQuestions() {
  const pages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const from = totalCount === 0 ? 0 : page * PAGE_SIZE + 1;
  const to = page * PAGE_SIZE + questions.length;
  el('count').textContent =
    `${totalCount} سؤال — بنعرض ${from} إلى ${to} (صفحة ${page + 1} من ${pages})`;
  el('page-label').textContent = `${page + 1} / ${pages}`;
  el('prev-page').disabled = page === 0;
  el('next-page').disabled = page + 1 >= pages;
  if (questions.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted">مفيش أسئلة مطابقة.</td></tr>';
    return;
  }
  tbody.innerHTML = questions
    .map((question) => {
      const categoryName =
        categories.find((c) => c.id === question.category_id)?.name_ar ??
        question.category_id;
      const nextStatus = question.status === 'published' ? 'draft' : 'published';
      const nextLabel = question.status === 'published' ? 'اسحب' : 'انشر';
      return `
        <tr>
          <td class="prompt">${escapeHtml(question.prompt)}</td>
          <td>${escapeHtml(categoryName)}</td>
          <td>${DIFFICULTY_LABEL[question.difficulty] ?? question.difficulty}</td>
          <td><span class="badge ${question.status}">${STATUS_LABEL[question.status] ?? question.status}</span></td>
          <td class="muted">${escapeHtml(question.source_name)}</td>
          <td>
            <button class="ghost small" data-edit="${question.id}">تعديل</button>
            <button class="ghost small" data-status="${question.id}" data-next="${nextStatus}">${nextLabel}</button>
          </td>
        </tr>`;
    })
    .join('');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// -------------------------------------------------------------- editor ------
function openEditor(question) {
  showError('editor-error', '');
  el('editor-title').textContent = question ? 'تعديل سؤال' : 'سؤال جديد';
  el('f-id').value = question?.id ?? '';
  el('f-prompt').value = question?.prompt ?? '';
  el('f-explanation').value = question?.explanation ?? '';
  el('f-category').value = question?.category_id ?? categories[0]?.id ?? '';
  el('f-difficulty').value = question?.difficulty ?? 'easy';
  el('f-status').value = question?.status ?? 'draft';
  el('f-age').value = question?.age_band ?? '13+';
  el('f-source-name').value = question?.source_name ?? '';
  el('f-source-url').value = question?.source_url ?? '';
  el('f-licence').value = question?.licence ?? '';
  const options = question?.options ?? ['', '', '', ''];
  for (let i = 0; i < 4; i += 1) {
    el(`f-o${i}`).value = options[i] ?? '';
  }
  const correct = question?.correct_index ?? 0;
  document.querySelectorAll('input[name="correct"]').forEach((radio) => {
    radio.checked = Number(radio.value) === Number(correct);
  });
  el('editor').showModal();
}

el('new-question').addEventListener('click', () => openEditor(null));
el('cancel-edit').addEventListener('click', () => el('editor').close());

tbody.addEventListener('click', async (event) => {
  const editId = event.target.getAttribute?.('data-edit');
  if (editId) {
    openEditor(questions.find((q) => q.id === editId));
    return;
  }
  const statusId = event.target.getAttribute?.('data-status');
  if (statusId) {
    const next = event.target.getAttribute('data-next');
    const patch = { status: next };
    if (next === 'published') patch.published_at = new Date().toISOString();
    const { error } = await supabase.from('questions').update(patch).eq('id', statusId);
    if (error) {
      showError('list-error', `التحديث فشل: ${error.message}`);
      return;
    }
    await loadQuestions();
  }
});

el('editor-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('editor-error', '');

  const options = [0, 1, 2, 3].map((i) => el(`f-o${i}`).value.trim());
  if (new Set(options).size !== 4) {
    showError('editor-error', 'الاختيارات الأربعة لازم يكونوا مختلفين.');
    return;
  }
  const correctRadio = document.querySelector('input[name="correct"]:checked');
  if (!correctRadio) {
    showError('editor-error', 'علّم على الإجابة الصح.');
    return;
  }

  const existingId = el('f-id').value;
  const row = {
    category_id: el('f-category').value,
    prompt: el('f-prompt').value.trim(),
    options,
    correct_index: Number(correctRadio.value),
    explanation: el('f-explanation').value.trim() || null,
    difficulty: el('f-difficulty').value,
    status: el('f-status').value,
    age_band: el('f-age').value.trim() || '13+',
    source_name: el('f-source-name').value.trim(),
    source_url: el('f-source-url').value.trim() || null,
    licence: el('f-licence').value.trim(),
  };
  if (row.status === 'published') {
    row.published_at = new Date().toISOString();
  }

  const { error } = existingId
    ? await supabase.from('questions').update(row).eq('id', existingId)
    : await supabase
        .from('questions')
        .insert({ ...row, id: `custom-${crypto.randomUUID()}` });

  if (error) {
    showError('editor-error', `الحفظ فشل: ${error.message}`);
    return;
  }
  el('editor').close();
  await loadQuestions();
});

for (const id of ['search', 'filter-category', 'filter-status']) {
  el(id).addEventListener('input', () => {
    page = 0;
    loadQuestions();
  });
}

el('prev-page').addEventListener('click', () => {
  if (page > 0) {
    page -= 1;
    loadQuestions();
  }
});

el('next-page').addEventListener('click', () => {
  if ((page + 1) * PAGE_SIZE < totalCount) {
    page += 1;
    loadQuestions();
  }
});

boot();
