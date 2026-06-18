const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueName = uuidv4() + path.extname(file.originalname);
    cb(null, uniqueName);
  }
});
const upload = multer({ storage });

const FIELD_TYPES = ['text', 'number', 'radio', 'checkbox', 'select', 'date', 'file'];
const OPTION_TYPES = ['radio', 'checkbox', 'select'];

function getCurrentDate() {
  return new Date().toISOString();
}

function generateFormId() {
  return 'form_' + uuidv4().replace(/-/g, '');
}

function generateFieldId() {
  return 'field_' + uuidv4().replace(/-/g, '');
}

function generateSubmissionId() {
  return 'sub_' + uuidv4().replace(/-/g, '');
}

function getFormVersionWithFields(formId, version = null) {
  const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
  if (!form) return null;

  const targetVersion = version || form.current_version;
  const formVersion = db.prepare(
    'SELECT * FROM form_versions WHERE form_id = ? AND version = ?'
  ).get(formId, targetVersion);
  if (!formVersion) return null;

  const fields = db.prepare(
    'SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order'
  ).all(formVersion.id);

  for (const field of fields) {
    field.required = !!field.required;
    if (OPTION_TYPES.includes(field.field_type)) {
      field.options = db.prepare(
        'SELECT id, option_value, option_label, sort_order FROM field_options WHERE field_id = ? ORDER BY sort_order'
      ).all(field.id);
    }
  }

  return {
    form: {
      id: form.id,
      name: formVersion.name,
      current_version: form.current_version,
      version: formVersion.version,
      form_version_id: formVersion.id,
      created_at: form.created_at,
      updated_at: form.updated_at,
      version_created_at: formVersion.created_at
    },
    fields
  };
}

function validateFields(fields) {
  if (!Array.isArray(fields) || fields.length === 0) {
    return '字段列表不能为空';
  }
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (!FIELD_TYPES.includes(field.field_type)) {
      return `不支持的字段类型: ${field.field_type}`;
    }
    if (!field.label || typeof field.label !== 'string') {
      return `第 ${i + 1} 个字段缺少标签`;
    }
    if (OPTION_TYPES.includes(field.field_type)) {
      if (!Array.isArray(field.options) || field.options.length === 0) {
        return `字段 "${field.label}" 需要选项列表`;
      }
      for (const opt of field.options) {
        if (!opt.option_value || !opt.option_label) {
          return `字段 "${field.label}" 的选项不完整`;
        }
      }
    }
  }
  return null;
}

app.get('/api/forms', (req, res) => {
  try {
    const forms = db.prepare(`
      SELECT f.*, 
             (SELECT COUNT(*) FROM form_submissions WHERE form_id = f.id) as submission_count
      FROM forms f ORDER BY f.updated_at DESC
    `).all();
    res.json({ success: true, data: forms });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/forms/:formId', (req, res) => {
  try {
    const { formId } = req.params;
    const version = req.query.version ? parseInt(req.query.version) : null;
    const result = getFormVersionWithFields(formId, version);
    if (!result) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/forms/:formId/versions', (req, res) => {
  try {
    const { formId } = req.params;
    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }
    const versions = db.prepare(`
      SELECT version, name, created_at, id as form_version_id,
             (SELECT COUNT(*) FROM form_submissions WHERE form_version_id = form_versions.id) as submission_count
      FROM form_versions WHERE form_id = ? ORDER BY version DESC
    `).all(formId);
    res.json({ success: true, data: versions });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/forms', (req, res) => {
  try {
    const { name, fields } = req.body;
    if (!name || typeof name !== 'string') {
      return res.status(400).json({ success: false, message: '表单名称必填' });
    }
    const fieldError = validateFields(fields);
    if (fieldError) {
      return res.status(400).json({ success: false, message: fieldError });
    }

    const formId = generateFormId();
    const now = getCurrentDate();

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO forms (id, name, current_version, created_at, updated_at)
        VALUES (?, ?, 1, ?, ?)
      `).run(formId, name, now, now);

      const versionInfo = db.prepare(`
        INSERT INTO form_versions (form_id, version, name, created_at)
        VALUES (?, 1, ?, ?)
      `).run(formId, name, now);
      const formVersionId = versionInfo.lastInsertRowid;

      for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        const fieldId = generateFieldId();
        db.prepare(`
          INSERT INTO form_fields (id, form_version_id, field_type, label, required, sort_order)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(fieldId, formVersionId, field.field_type, field.label, field.required ? 1 : 0, i);

        if (OPTION_TYPES.includes(field.field_type)) {
          for (let j = 0; j < field.options.length; j++) {
            const opt = field.options[j];
            db.prepare(`
              INSERT INTO field_options (field_id, option_value, option_label, sort_order)
              VALUES (?, ?, ?, ?)
            `).run(fieldId, opt.option_value, opt.option_label, j);
          }
        }
      }
      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }
    const result = getFormVersionWithFields(formId);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.put('/api/forms/:formId', (req, res) => {
  try {
    const { formId } = req.params;
    const { name, fields } = req.body;

    const existingForm = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!existingForm) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }
    if (!name || typeof name !== 'string') {
      return res.status(400).json({ success: false, message: '表单名称必填' });
    }
    const fieldError = validateFields(fields);
    if (fieldError) {
      return res.status(400).json({ success: false, message: fieldError });
    }

    const newVersion = existingForm.current_version + 1;
    const now = getCurrentDate();

    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE forms SET name = ?, current_version = ?, updated_at = ? WHERE id = ?
      `).run(name, newVersion, now, formId);

      const versionInfo = db.prepare(`
        INSERT INTO form_versions (form_id, version, name, created_at)
        VALUES (?, ?, ?, ?)
      `).run(formId, newVersion, name, now);
      const formVersionId = versionInfo.lastInsertRowid;

      for (let i = 0; i < fields.length; i++) {
        const field = fields[i];
        const fieldId = generateFieldId();
        db.prepare(`
          INSERT INTO form_fields (id, form_version_id, field_type, label, required, sort_order)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(fieldId, formVersionId, field.field_type, field.label, field.required ? 1 : 0, i);

        if (OPTION_TYPES.includes(field.field_type)) {
          for (let j = 0; j < field.options.length; j++) {
            const opt = field.options[j];
            db.prepare(`
              INSERT INTO field_options (field_id, option_value, option_label, sort_order)
              VALUES (?, ?, ?, ?)
            `).run(fieldId, opt.option_value, opt.option_label, j);
          }
        }
      }
      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }
    const result = getFormVersionWithFields(formId);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/forms/:formId', (req, res) => {
  try {
    const { formId } = req.params;
    const result = db.prepare('DELETE FROM forms WHERE id = ?').run(formId);
    if (result.changes === 0) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }
    res.json({ success: true, message: '删除成功' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/forms/:formId/submissions', (req, res) => {
  try {
    const { formId } = req.params;
    const page = parseInt(req.query.page) || 1;
    const pageSize = parseInt(req.query.pageSize) || 20;
    const offset = (page - 1) * pageSize;

    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    const total = db.prepare(
      'SELECT COUNT(*) as count FROM form_submissions WHERE form_id = ?'
    ).get(formId).count;

    const submissions = db.prepare(`
      SELECT * FROM form_submissions 
      WHERE form_id = ? ORDER BY submitted_at DESC
      LIMIT ? OFFSET ?
    `).all(formId, pageSize, offset);

    for (const sub of submissions) {
      const values = db.prepare(`
        SELECT sv.*, ff.label, ff.field_type
        FROM submission_values sv
        JOIN form_fields ff ON sv.field_id = ff.id
        WHERE sv.submission_id = ?
      `).all(sub.id);
      sub.values = values;

      const files = db.prepare(`
        SELECT sf.*, ff.label
        FROM submission_files sf
        JOIN form_fields ff ON sf.field_id = ff.id
        WHERE sf.submission_id = ?
      `).all(sub.id);
      sub.files = files;
    }

    res.json({ success: true, data: submissions, total, page, pageSize });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/forms/:formId/submissions', upload.array('files'), (req, res) => {
  try {
    const { formId } = req.params;
    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    let submissionData;
    try {
      submissionData = req.body.data ? JSON.parse(req.body.data) : req.body;
    } catch (e) {
      submissionData = req.body;
    }

    const formVersion = db.prepare(
      'SELECT * FROM form_versions WHERE form_id = ? AND version = ?'
    ).get(formId, form.current_version);

    const fields = db.prepare(
      'SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order'
    ).all(formVersion.id);

    for (const field of fields) {
      const hasValue = submissionData.hasOwnProperty(field.id) &&
        submissionData[field.id] !== null &&
        submissionData[field.id] !== undefined &&
        submissionData[field.id] !== '';
      
      if (field.required && !hasValue && field.field_type !== 'file') {
        return res.status(400).json({ success: false, message: `字段 "${field.label}" 必填` });
      }

      if (OPTION_TYPES.includes(field.field_type) && submissionData[field.id]) {
        const options = db.prepare('SELECT option_value FROM field_options WHERE field_id = ?').all(field.id);
        const validValues = new Set(options.map(o => o.option_value));
        
        if (field.field_type === 'checkbox') {
          const values = Array.isArray(submissionData[field.id]) 
            ? submissionData[field.id] 
            : String(submissionData[field.id]).split(',').map(s => s.trim()).filter(Boolean);
          for (const v of values) {
            if (!validValues.has(v)) {
              return res.status(400).json({ success: false, message: `字段 "${field.label}" 包含无效选项` });
            }
          }
        } else {
          if (!validValues.has(String(submissionData[field.id]))) {
            return res.status(400).json({ success: false, message: `字段 "${field.label}" 包含无效选项` });
          }
        }
      }
    }

    const fileFields = fields.filter(f => f.field_type === 'file');
    const uploadedFiles = req.files || [];
    
    for (const ff of fileFields) {
      const fileUploaded = uploadedFiles.some(f => f.fieldname === ff.id || f.fieldname === 'files');
      if (ff.required && !fileUploaded) {
        return res.status(400).json({ success: false, message: `必须上传 "${ff.label}" 文件` });
      }
    }

    const submissionId = generateSubmissionId();
    const now = getCurrentDate();

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO form_submissions (id, form_id, form_version_id, submitted_at)
        VALUES (?, ?, ?, ?)
      `).run(submissionId, formId, formVersion.id, now);

      for (const field of fields) {
        if (field.field_type === 'file') continue;
        
        let value = submissionData[field.id];
        if (value !== undefined && value !== null) {
          if (field.field_type === 'checkbox') {
            const arr = Array.isArray(value) ? value : String(value).split(',').map(s => s.trim()).filter(Boolean);
            value = JSON.stringify(arr);
          } else {
            value = String(value);
          }
          db.prepare(`
            INSERT INTO submission_values (submission_id, field_id, field_value)
            VALUES (?, ?, ?)
          `).run(submissionId, field.id, value);
        }
      }

      const fileFieldMap = {};
      for (const ff of fileFields) {
        fileFieldMap[ff.id] = ff;
      }

      for (const file of uploadedFiles) {
        let matchedFieldId = null;
        if (fileFieldMap[file.fieldname]) {
          matchedFieldId = file.fieldname;
        } else if (file.fieldname === 'files' && fileFields.length > 0) {
          matchedFieldId = fileFields[0].id;
        }
        if (matchedFieldId) {
          db.prepare(`
            INSERT INTO submission_files (submission_id, field_id, file_name, file_path, file_size, mime_type)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(
            submissionId,
            matchedFieldId,
            file.originalname,
            '/uploads/' + file.filename,
            file.size,
            file.mimetype
          );
        }
      }
      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }
    res.status(201).json({ success: true, data: { submission_id: submissionId, submitted_at: now } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/forms/:formId/export', (req, res) => {
  try {
    const { formId } = req.params;
    const format = (req.query.format || 'csv').toLowerCase();
    const formData = getFormVersionWithFields(formId);
    if (!formData) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    const { form, fields } = formData;
    const submissions = db.prepare(`
      SELECT * FROM form_submissions WHERE form_id = ? ORDER BY submitted_at
    `).all(formId);

    const exportData = [];
    for (const sub of submissions) {
      const row = {
        提交ID: sub.id,
        提交时间: sub.submitted_at,
        版本: db.prepare('SELECT version FROM form_versions WHERE id = ?').get(sub.form_version_id)?.version || 1
      };
      const values = db.prepare(
        'SELECT field_id, field_value FROM submission_values WHERE submission_id = ?'
      ).all(sub.id);
      const valueMap = {};
      for (const v of values) valueMap[v.field_id] = v.field_value;

      const files = db.prepare(
        'SELECT field_id, file_name, file_path FROM submission_files WHERE submission_id = ?'
      ).all(sub.id);
      const fileMap = {};
      for (const f of files) {
        if (!fileMap[f.field_id]) fileMap[f.field_id] = [];
        fileMap[f.field_id].push(`${f.file_name}(${f.file_path})`);
      }

      for (const field of fields) {
        let val = valueMap[field.id] || '';
        if (field.field_type === 'checkbox' && val) {
          try {
            const arr = JSON.parse(val);
            val = arr.join('; ');
          } catch (e) {}
        }
        if (field.field_type === 'file' && fileMap[field.id]) {
          val = fileMap[field.id].join('; ');
        }
        row[`${field.label}(${field.field_type})`] = val;
      }
      exportData.push(row);
    }

    if (format === 'json') {
      const filename = `form_${formId}_export.json`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.json({
        form: { id: form.id, name: form.name, current_version: form.current_version },
        submissions: exportData
      });
    }

    const headers = Object.keys(exportData[0] || {});
    let csv = '\uFEFF' + headers.join(',') + '\n';
    for (const row of exportData) {
      const values = headers.map(h => {
        let v = row[h] || '';
        v = String(v).replace(/"/g, '""');
        if (v.includes(',') || v.includes('\n') || v.includes('"')) {
          v = `"${v}"`;
        }
        return v;
      });
      csv += values.join(',') + '\n';
    }
    const filename = `form_${formId}_export.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/forms/:formId/analytics', (req, res) => {
  try {
    const { formId } = req.params;
    const formData = getFormVersionWithFields(formId);
    if (!formData) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    const { form, fields } = formData;
    const totalSubmissions = db.prepare(
      'SELECT COUNT(*) as count FROM form_submissions WHERE form_id = ?'
    ).get(formId).count;

    const dailyTrend = db.prepare(`
      SELECT 
        date(submitted_at) as date,
        COUNT(*) as count
      FROM form_submissions 
      WHERE form_id = ?
      GROUP BY date(submitted_at)
      ORDER BY date
    `).all(formId);

    const last30Days = [];
    const trendMap = {};
    for (const d of dailyTrend) trendMap[d.date] = d.count;
    const today = new Date();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      last30Days.push({
        date: dateStr,
        count: trendMap[dateStr] || 0
      });
    }

    const optionStats = [];
    for (const field of fields) {
      if (!OPTION_TYPES.includes(field.field_type)) continue;

      const options = field.options || [];
      const optionCounts = {};
      for (const opt of options) optionCounts[opt.option_value] = 0;

      const subIds = db.prepare(`
        SELECT fs.id FROM form_submissions fs
        JOIN form_fields ff ON ff.form_version_id = fs.form_version_id
        WHERE fs.form_id = ? AND ff.id = ?
      `).all(formId, field.id);

      const validSubIds = subIds.map(s => s.id);
      if (validSubIds.length > 0) {
        const placeholders = validSubIds.map(() => '?').join(',');
        const values = db.prepare(`
          SELECT field_value FROM submission_values 
          WHERE field_id = ? AND submission_id IN (${placeholders})
        `).all(field.id, ...validSubIds);

        for (const v of values) {
          if (!v.field_value) continue;
          if (field.field_type === 'checkbox') {
            try {
              const arr = JSON.parse(v.field_value);
              for (const item of arr) {
                if (optionCounts.hasOwnProperty(item)) optionCounts[item]++;
              }
            } catch (e) {}
          } else {
            if (optionCounts.hasOwnProperty(v.field_value)) optionCounts[v.field_value]++;
          }
        }
      }

      const totalAnswered = validSubIds.length;
      const stats = {
        field_id: field.id,
        label: field.label,
        field_type: field.field_type,
        total_answered: totalAnswered,
        options: []
      };
      for (const opt of options) {
        const count = optionCounts[opt.option_value] || 0;
        stats.options.push({
          value: opt.option_value,
          label: opt.option_label,
          count,
          percentage: totalAnswered > 0 ? Math.round((count / totalAnswered) * 10000) / 100 : 0
        });
      }
      optionStats.push(stats);
    }

    res.json({
      success: true,
      data: {
        form_id: form.id,
        form_name: form.name,
        total_submissions: totalSubmissions,
        daily_trend: last30Days,
        all_time_trend: dailyTrend,
        option_statistics: optionStats
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`\n========================================`);
  console.log(`  表单/问卷系统启动成功!`);
  console.log(`  服务器地址: http://localhost:${PORT}`);
  console.log(`  管理界面:   http://localhost:${PORT}/`);
  console.log(`========================================\n`);
});
