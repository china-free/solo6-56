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
    const versionParam = req.query.version;
    const offset = (page - 1) * pageSize;

    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    let countQuery = 'SELECT COUNT(*) as count FROM form_submissions WHERE form_id = ?';
    let dataQuery = `
      SELECT fs.*, fv.version as version_number, fv.name as version_name
      FROM form_submissions fs
      JOIN form_versions fv ON fs.form_version_id = fv.id
      WHERE fs.form_id = ?
    `;
    const countParams = [formId];
    const dataParams = [formId];

    if (versionParam && versionParam !== 'all' && versionParam !== '') {
      const version = parseInt(versionParam);
      const formVersion = db.prepare(
        'SELECT id FROM form_versions WHERE form_id = ? AND version = ?'
      ).get(formId, version);
      if (!formVersion) {
        return res.status(404).json({ success: false, message: '版本不存在' });
      }
      countQuery += ' AND form_version_id = ?';
      dataQuery += ' AND fs.form_version_id = ?';
      countParams.push(formVersion.id);
      dataParams.push(formVersion.id);
    }

    dataQuery += ' ORDER BY fs.submitted_at DESC LIMIT ? OFFSET ?';

    const total = db.prepare(countQuery).get(...countParams).count;
    const submissions = db.prepare(dataQuery).all(...dataParams, pageSize, offset);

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

      delete sub.form_version_id;
    }

    res.json({ success: true, data: submissions, total, page, pageSize });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/forms/:formId/submissions', upload.any(), (req, res) => {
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
      const fileUploaded = uploadedFiles.some(f => f.fieldname === ff.id);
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
        const matchedFieldId = file.fieldname;
        if (fileFieldMap[matchedFieldId]) {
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
    const versionParam = req.query.version;

    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    let targetFields = [];
    let submissions = [];

    if (versionParam && versionParam !== 'all' && versionParam !== '') {
      const version = parseInt(versionParam);
      const formVersion = db.prepare(
        'SELECT * FROM form_versions WHERE form_id = ? AND version = ?'
      ).get(formId, version);
      if (!formVersion) {
        return res.status(404).json({ success: false, message: '版本不存在' });
      }
      const fields = db.prepare(
        'SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order'
      ).all(formVersion.id);
      for (const f of fields) {
        if (OPTION_TYPES.includes(f.field_type)) {
          f.options = db.prepare(
            'SELECT id, option_value, option_label FROM field_options WHERE field_id = ? ORDER BY sort_order'
          ).all(f.id);
        }
      }
      targetFields = fields.map(f => ({
        key: `v${version}_${f.id}`,
        label: f.label,
        field_type: f.field_type,
        field_ids: [f.id],
        version: version
      }));
      submissions = db.prepare(`
        SELECT * FROM form_submissions 
        WHERE form_id = ? AND form_version_id = ?
        ORDER BY submitted_at
      `).all(formId, formVersion.id);
    } else {
      const versions = db.prepare(
        'SELECT * FROM form_versions WHERE form_id = ? ORDER BY version'
      ).all(formId);

      const fieldMap = new Map();
      for (const v of versions) {
        const fields = db.prepare(
          'SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order'
        ).all(v.id);
        for (const f of fields) {
          const mapKey = `${f.label}||${f.field_type}`;
          if (!fieldMap.has(mapKey)) {
            fieldMap.set(mapKey, {
              key: mapKey,
              label: f.label,
              field_type: f.field_type,
              field_ids: [],
              sort_order: f.sort_order + v.version * 1000
            });
          }
          fieldMap.get(mapKey).field_ids.push(f.id);
        }
      }
      targetFields = Array.from(fieldMap.values()).sort((a, b) => a.sort_order - b.sort_order);

      submissions = db.prepare(`
        SELECT * FROM form_submissions WHERE form_id = ? ORDER BY submitted_at
      `).all(formId);
    }

    const exportData = [];
    for (const sub of submissions) {
      const versionInfo = db.prepare(
        'SELECT version, name FROM form_versions WHERE id = ?'
      ).get(sub.form_version_id);

      const row = {
        提交ID: sub.id,
        版本: 'v' + (versionInfo?.version || 1),
        版本名称: versionInfo?.name || '',
        提交时间: sub.submitted_at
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

      for (const field of targetFields) {
        let val = '';
        for (const fid of field.field_ids) {
          if (valueMap[fid] !== undefined && valueMap[fid] !== null && valueMap[fid] !== '') {
            if (field.field_type === 'checkbox') {
              try {
                const arr = JSON.parse(valueMap[fid]);
                val = Array.isArray(arr) ? arr.join('; ') : valueMap[fid];
              } catch (e) {
                val = valueMap[fid];
              }
            } else {
              val = valueMap[fid];
            }
            break;
          }
          if (field.field_type === 'file' && fileMap[fid]) {
            val = fileMap[fid].join('; ');
            break;
          }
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
        export_mode: versionParam && versionParam !== 'all' ? `version_${versionParam}` : 'all_versions',
        field_count: targetFields.length,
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

app.get('/api/forms/:formId/versions/diff', (req, res) => {
  try {
    const { formId } = req.params;
    const fromVersion = req.query.from ? parseInt(req.query.from) : null;
    const toVersion = req.query.to ? parseInt(req.query.to) : null;

    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    const versions = db.prepare(
      'SELECT * FROM form_versions WHERE form_id = ? ORDER BY version'
    ).all(formId);

    if (versions.length < 2) {
      return res.json({ success: true, data: { has_diff: false, message: '只有一个版本，无法对比' } });
    }

    const targetFrom = fromVersion || versions[versions.length - 2].version;
    const targetTo = toVersion || versions[versions.length - 1].version;

    const fromV = versions.find(v => v.version === targetFrom);
    const toV = versions.find(v => v.version === targetTo);
    if (!fromV || !toV) {
      return res.status(404).json({ success: false, message: '指定版本不存在' });
    }

    function getFieldsForVersion(versionRow) {
      const fields = db.prepare(
        'SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order'
      ).all(versionRow.id);
      for (const f of fields) {
        if (OPTION_TYPES.includes(f.field_type)) {
          f.options = db.prepare(
            'SELECT option_value, option_label FROM field_options WHERE field_id = ? ORDER BY sort_order'
          ).all(f.id);
        }
        f.required = !!f.required;
      }
      return fields;
    }

    const fromFields = getFieldsForVersion(fromV);
    const toFields = getFieldsForVersion(toV);

    const fromMap = new Map();
    for (const f of fromFields) fromMap.set(`${f.label}||${f.field_type}`, f);
    const toMap = new Map();
    for (const f of toFields) toMap.set(`${f.label}||${f.field_type}`, f);

    const added = [];
    const removed = [];
    const modified = [];
    const unchanged = [];

    for (const [key, f] of toMap) {
      if (!fromMap.has(key)) {
        added.push({ label: f.label, field_type: f.field_type, required: f.required, options: f.options || [] });
      } else {
        const oldF = fromMap.get(key);
        const changes = [];
        if (oldF.required !== f.required) changes.push({ field: 'required', from: oldF.required, to: f.required });
        if (OPTION_TYPES.includes(f.field_type)) {
          const oldOpts = new Map((oldF.options || []).map(o => [o.option_value, o.option_label]));
          const newOpts = new Map((f.options || []).map(o => [o.option_value, o.option_label]));
          const optAdded = [];
          const optRemoved = [];
          const optModified = [];
          for (const [val, label] of newOpts) {
            if (!oldOpts.has(val)) optAdded.push({ option_value: val, option_label: label });
            else if (oldOpts.get(val) !== label) optModified.push({ option_value: val, old_label: oldOpts.get(val), new_label: label });
          }
          for (const [val, label] of oldOpts) {
            if (!newOpts.has(val)) optRemoved.push({ option_value: val, option_label: label });
          }
          if (optAdded.length || optRemoved.length || optModified.length) {
            changes.push({ field: 'options', options_added: optAdded, options_removed: optRemoved, options_modified: optModified });
          }
        }
        if (changes.length > 0) {
          modified.push({ label: f.label, field_type: f.field_type, changes });
        } else {
          unchanged.push({ label: f.label, field_type: f.field_type });
        }
      }
    }

    for (const [key, f] of fromMap) {
      if (!toMap.has(key)) {
        removed.push({ label: f.label, field_type: f.field_type, required: f.required, options: f.options || [] });
      }
    }

    res.json({
      success: true,
      data: {
        has_diff: true,
        from: { version: fromV.version, name: fromV.name, field_count: fromFields.length },
        to: { version: toV.version, name: toV.name, field_count: toFields.length },
        summary: { added: added.length, removed: removed.length, modified: modified.length, unchanged: unchanged.length },
        added,
        removed,
        modified,
        unchanged
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/forms/:formId/analytics', (req, res) => {
  try {
    const { formId } = req.params;
    const versionParam = req.query.version;

    const form = db.prepare('SELECT * FROM forms WHERE id = ?').get(formId);
    if (!form) {
      return res.status(404).json({ success: false, message: '表单不存在' });
    }

    const versions = db.prepare(
      'SELECT * FROM form_versions WHERE form_id = ? ORDER BY version'
    ).all(formId);

    const allFieldsByVersion = {};
    for (const v of versions) {
      const fields = db.prepare(
        'SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order'
      ).all(v.id);
      for (const f of fields) {
        if (OPTION_TYPES.includes(f.field_type)) {
          f.options = db.prepare(
            'SELECT id, option_value, option_label, sort_order FROM field_options WHERE field_id = ? ORDER BY sort_order'
          ).all(f.id);
        }
      }
      allFieldsByVersion[v.id] = { version: v, fields };
    }

    const totalSubmissions = db.prepare(
      'SELECT COUNT(*) as count FROM form_submissions WHERE form_id = ?'
    ).get(formId).count;

    const dailyTrendAll = db.prepare(`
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
    for (const d of dailyTrendAll) trendMap[d.date] = d.count;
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

    function calculateStatsForFields(fields, formVersionId = null) {
      const stats = [];
      for (const field of fields) {
        if (!OPTION_TYPES.includes(field.field_type)) continue;

        const options = field.options || [];
        const optionCounts = {};
        const optionLabels = {};
        for (const opt of options) {
          optionCounts[opt.option_value] = 0;
          optionLabels[opt.option_value] = opt.option_label;
        }

        let subIds;
        if (formVersionId) {
          subIds = db.prepare(`
            SELECT id FROM form_submissions WHERE form_version_id = ?
          `).all(formVersionId).map(s => s.id);
        } else {
          subIds = db.prepare(`
            SELECT fs.id FROM form_submissions fs
            JOIN form_fields ff ON ff.form_version_id = fs.form_version_id
            WHERE fs.form_id = ? AND ff.id = ?
          `).all(formId, field.id).map(s => s.id);
        }

        if (subIds.length > 0) {
          const placeholders = subIds.map(() => '?').join(',');
          const values = db.prepare(`
            SELECT field_value FROM submission_values 
            WHERE field_id = ? AND submission_id IN (${placeholders})
          `).all(field.id, ...subIds);

          for (const v of values) {
            if (!v.field_value) continue;
            if (field.field_type === 'checkbox') {
              try {
                const arr = JSON.parse(v.field_value);
                if (Array.isArray(arr)) {
                  for (const item of arr) {
                    if (optionCounts.hasOwnProperty(item)) optionCounts[item]++;
                  }
                }
              } catch (e) {}
            } else {
              if (optionCounts.hasOwnProperty(v.field_value)) optionCounts[v.field_value]++;
            }
          }
        }

        const totalAnswered = subIds.length;
        const fieldStat = {
          field_id: field.id,
          label: field.label,
          field_type: field.field_type,
          total_answered: totalAnswered,
          options: []
        };
        for (const opt of options) {
          const count = optionCounts[opt.option_value] || 0;
          fieldStat.options.push({
            value: opt.option_value,
            label: opt.option_label,
            count,
            percentage: totalAnswered > 0 ? Math.round((count / totalAnswered) * 10000) / 100 : 0
          });
        }
        stats.push(fieldStat);
      }
      return stats;
    }

    function mergeFieldStats(versionsList, fieldsMap) {
      const mergedMap = new Map();
      for (const v of versionsList) {
        const vData = fieldsMap[v.id];
        if (!vData) continue;
        for (const stat of vData.stats) {
          const key = `${stat.label}||${stat.field_type}`;
          if (!mergedMap.has(key)) {
            mergedMap.set(key, {
              label: stat.label,
              field_type: stat.field_type,
              total_answered: 0,
              options: new Map()
            });
          }
          const merged = mergedMap.get(key);
          merged.total_answered += stat.total_answered;
          for (const opt of stat.options) {
            if (!merged.options.has(opt.value)) {
              merged.options.set(opt.value, { value: opt.value, label: opt.label, count: 0 });
            }
            merged.options.get(opt.value).count += opt.count;
          }
        }
      }
      const result = [];
      for (const [, m] of mergedMap) {
        const total = m.total_answered;
        result.push({
          label: m.label,
          field_type: m.field_type,
          total_answered: total,
          options: Array.from(m.options.values()).map(o => ({
            value: o.value,
            label: o.label,
            count: o.count,
            percentage: total > 0 ? Math.round((o.count / total) * 10000) / 100 : 0
          }))
        });
      }
      return result;
    }

    const versionStats = [];
    for (const v of versions) {
      const vFields = allFieldsByVersion[v.id]?.fields || [];
      const stats = calculateStatsForFields(vFields, v.id);
      const subCount = db.prepare(
        'SELECT COUNT(*) as count FROM form_submissions WHERE form_version_id = ?'
      ).get(v.id).count;

      const dailyTrend = db.prepare(`
        SELECT date(submitted_at) as date, COUNT(*) as count
        FROM form_submissions WHERE form_version_id = ?
        GROUP BY date(submitted_at) ORDER BY date
      `).all(v.id);

      versionStats.push({
        version: v.version,
        name: v.name,
        version_id: v.id,
        created_at: v.created_at,
        submission_count: subCount,
        option_statistics: stats,
        daily_trend: dailyTrend
      });
    }

    let overallOptionStats = [];
    let finalTotalSubmissions = totalSubmissions;
    let finalDailyTrend = last30Days;
    let finalAllTimeTrend = dailyTrendAll;

    if (versionParam && versionParam !== 'all' && versionParam !== '') {
      const targetVersion = parseInt(versionParam);
      const vs = versionStats.find(v => v.version === targetVersion);
      if (!vs) {
        return res.status(404).json({ success: false, message: '版本不存在' });
      }
      overallOptionStats = vs.option_statistics;
      finalTotalSubmissions = vs.submission_count;

      const vTrendMap = {};
      for (const d of vs.daily_trend) vTrendMap[d.date] = d.count;
      const vLast30 = [];
      for (let i = 29; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const dateStr = d.toISOString().split('T')[0];
        vLast30.push({ date: dateStr, count: vTrendMap[dateStr] || 0 });
      }
      finalDailyTrend = vLast30;
      finalAllTimeTrend = vs.daily_trend;
    } else {
      const tempMap = {};
      for (const vs of versionStats) {
        tempMap[vs.version_id] = { stats: vs.option_statistics };
      }
      overallOptionStats = mergeFieldStats(versions, tempMap);
    }

    res.json({
      success: true,
      data: {
        form_id: form.id,
        form_name: form.name,
        current_version: form.current_version,
        total_submissions: finalTotalSubmissions,
        daily_trend: finalDailyTrend,
        all_time_trend: finalAllTimeTrend,
        option_statistics: overallOptionStats,
        by_version: versionStats.map(v => ({
          version: v.version,
          name: v.name,
          submission_count: v.submission_count,
          option_statistics: v.option_statistics
        }))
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
