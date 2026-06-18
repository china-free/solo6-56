const http = require('http');

function request(path, method = 'GET', data = null, isJson = true) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 3000,
      path: path,
      method: method,
      headers: {}
    };
    let postData = null;
    if (data) {
      if (isJson) {
        postData = JSON.stringify(data);
        options.headers['Content-Type'] = 'application/json';
        options.headers['Content-Length'] = Buffer.byteLength(postData);
      } else {
        postData = data;
        options.headers['Content-Type'] = 'multipart/form-data';
      }
    }
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, data: body });
        }
      });
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

let formId = null;
let v1Fields = {};
let v2Fields = {};

async function test() {
  console.log('========== 多版本数据一致性测试 ==========\n');

  console.log('▶ 第1步: 创建 v1 表单');
  const form1 = {
    name: '用户调研 V1',
    fields: [
      { field_type: 'text', label: '您的姓名', required: true },
      { field_type: 'radio', label: '您的性别', required: true, options: [
        { option_value: 'male', option_label: '男' },
        { option_value: 'female', option_label: '女' }
      ]},
      { field_type: 'select', label: '您的职业', required: false, options: [
        { option_value: 'it', option_label: 'IT/互联网' },
        { option_value: 'edu', option_label: '教育' },
        { option_value: 'other', option_label: '其他' }
      ]},
      { field_type: 'checkbox', label: '您感兴趣的', required: false, options: [
        { option_value: 'tech', option_label: '科技' },
        { option_value: 'sport', option_label: '运动' },
        { option_value: 'music', option_label: '音乐' }
      ]}
    ]
  };
  let r = await request('/api/forms', 'POST', form1);
  formId = r.data.form.id;
  for (const f of r.data.fields) v1Fields[f.label] = f.id;
  console.log('  ✓ 表单创建成功, ID:', formId);

  console.log('\n▶ 第2步: 向 v1 提交 3 条数据');
  const v1Submits = [
    { name: '张三', gender: 'male', job: 'it', interest: ['tech', 'sport'] },
    { name: '李四', gender: 'female', job: 'edu', interest: ['music', 'tech'] },
    { name: '王五', gender: 'male', job: 'other', interest: ['sport'] }
  ];
  for (let i = 0; i < v1Submits.length; i++) {
    const s = v1Submits[i];
    const payload = {
      [v1Fields['您的姓名']]: s.name,
      [v1Fields['您的性别']]: s.gender,
      [v1Fields['您的职业']]: s.job,
      [v1Fields['您感兴趣的']]: s.interest
    };
    r = await request(`/api/forms/${formId}/submissions`, 'POST', payload);
    console.log(`  ✓ 第${i+1}条提交成功`);
  }

  console.log('\n▶ 第3步: 升级到 v2 (性别+其他, 职业+金融, 兴趣-音乐+旅游, 新增年龄段)');
  const form2 = {
    name: '用户调研 V2',
    fields: [
      { field_type: 'text', label: '您的姓名', required: true },
      { field_type: 'radio', label: '您的性别', required: true, options: [
        { option_value: 'male', option_label: '男' },
        { option_value: 'female', option_label: '女' },
        { option_value: 'other', option_label: '其他' }
      ]},
      { field_type: 'select', label: '您的职业', required: false, options: [
        { option_value: 'it', option_label: 'IT/互联网' },
        { option_value: 'edu', option_label: '教育' },
        { option_value: 'finance', option_label: '金融' },
        { option_value: 'other', option_label: '其他' }
      ]},
      { field_type: 'checkbox', label: '您感兴趣的', required: false, options: [
        { option_value: 'tech', option_label: '科技' },
        { option_value: 'sport', option_label: '运动' },
        { option_value: 'travel', option_label: '旅游' }
      ]},
      { field_type: 'radio', label: '年龄段', required: false, options: [
        { option_value: '18-25', option_label: '18-25岁' },
        { option_value: '26-35', option_label: '26-35岁' },
        { option_value: '36+', option_label: '36岁以上' }
      ]}
    ]
  };
  r = await request(`/api/forms/${formId}`, 'PUT', form2);
  for (const f of r.data.fields) v2Fields[f.label] = f.id;
  console.log('  ✓ 升级到 v2');

  console.log('\n▶ 第4步: 向 v2 提交 2 条数据');
  const v2Submits = [
    { name: '赵六', gender: 'other', job: 'finance', interest: ['travel', 'tech'], age: '26-35' },
    { name: '钱七', gender: 'female', job: 'it', interest: ['travel'], age: '18-25' }
  ];
  for (let i = 0; i < v2Submits.length; i++) {
    const s = v2Submits[i];
    const payload = {
      [v2Fields['您的姓名']]: s.name,
      [v2Fields['您的性别']]: s.gender,
      [v2Fields['您的职业']]: s.job,
      [v2Fields['您感兴趣的']]: s.interest,
      [v2Fields['年龄段']]: s.age
    };
    r = await request(`/api/forms/${formId}/submissions`, 'POST', payload);
    console.log(`  ✓ 第${i+1}条提交成功`);
  }

  console.log('\n========== 提交记录 API 测试 ==========');

  console.log('\n▶ 第5步: 获取全部提交记录 - 验证版本号显示');
  r = await request(`/api/forms/${formId}/submissions`);
  console.log('  总提交数:', r.data.total);
  const allSubs = r.data.data;
  const v1SubsInAll = allSubs.filter(s => s.version_number === 1);
  const v2SubsInAll = allSubs.filter(s => s.version_number === 2);
  console.log(`  v1提交: ${v1SubsInAll.length}条, v2提交: ${v2SubsInAll.length}条`);
  const hasVersionNumber = allSubs.every(s => typeof s.version_number === 'number');
  const hasVersionName = allSubs.every(s => typeof s.version_name === 'string');
  const noFormVersionId = allSubs.every(s => !s.form_version_id);
  console.log(`  version_number 字段: ${hasVersionNumber ? '✓' : '✗'}`);
  console.log(`  version_name 字段: ${hasVersionName ? '✓' : '✗'}`);
  console.log(`  已移除 form_version_id: ${noFormVersionId ? '✓' : '✗'}`);

  console.log('\n▶ 第6步: 按版本过滤 - 仅查看 v1 提交');
  r = await request(`/api/forms/${formId}/submissions?version=1`);
  console.log('  v1 提交数:', r.data.total, '(应为3)');
  const allV1 = r.data.data.every(s => s.version_number === 1);
  console.log(`  全部是v1: ${allV1 ? '✓' : '✗'}`);

  console.log('\n▶ 第7步: 按版本过滤 - 仅查看 v2 提交');
  r = await request(`/api/forms/${formId}/submissions?version=2`);
  console.log('  v2 提交数:', r.data.total, '(应为2)');
  const allV2 = r.data.data.every(s => s.version_number === 2);
  console.log(`  全部是v2: ${allV2 ? '✓' : '✗'}`);

  console.log('\n========== 版本对比 API 测试 ==========');

  console.log('\n▶ 第8步: 获取 v1→v2 版本对比');
  r = await request(`/api/forms/${formId}/versions/diff?from=1&to=2`);
  if (r.data.success && r.data.data.has_diff) {
    const diff = r.data.data;
    console.log(`  ✓ 对比成功: v${diff.from.version} → v${diff.to.version}`);
    console.log(`  摘要: +${diff.summary.added} 新增, -${diff.summary.removed} 删除, ~${diff.summary.modified} 修改, =${diff.summary.unchanged} 不变`);
    console.log('  新增字段:', diff.added.map(f => `${f.label}(${f.field_type})`).join(', '));
    console.log('  删除字段:', diff.removed.map(f => `${f.label}(${f.field_type})`).join(', ') || '无');
    console.log('  修改字段:');
    diff.modified.forEach(f => {
      console.log(`    ${f.label}:`);
      f.changes.forEach(c => {
        if (c.field === 'required') console.log(`      必填: ${c.from} → ${c.to}`);
        if (c.field === 'options') {
          if (c.options_added.length) console.log(`      新增选项: ${c.options_added.map(o => o.option_label).join(', ')}`);
          if (c.options_removed.length) console.log(`      移除选项: ${c.options_removed.map(o => o.option_label).join(', ')}`);
          if (c.options_modified.length) console.log(`      修改标签: ${c.options_modified.map(o => `${o.old_label}→${o.new_label}`).join(', ')}`);
        }
      });
    });
    console.log('  不变字段:', diff.unchanged.map(f => f.label).join(', '));

    const diffCorrect = diff.added.length === 1 && diff.removed.length === 0 &&
      diff.modified.length === 3 && diff.unchanged.length === 1;
    console.log(`  对比结果正确性: ${diffCorrect ? '✓' : '✗'}`);
  }

  console.log('\n========== 导出功能测试 ==========');

  console.log('\n▶ 第9步: 导出全部版本');
  r = await request(`/api/forms/${formId}/export?format=json`);
  const v1ExportSubs = r.data.submissions.filter(s => s.版本 === 'v1');
  const v2ExportSubs = r.data.submissions.filter(s => s.版本 === 'v2');
  console.log(`  v1导出: ${v1ExportSubs.length}条, v2导出: ${v2ExportSubs.length}条`);
  const v1DataComplete = v1ExportSubs.every(s => s['您的性别(radio)'] !== '');
  const v2DataComplete = v2ExportSubs.every(s => s['年龄段(radio)'] !== '');
  console.log(`  v1数据完整: ${v1DataComplete ? '✓' : '✗'}`);
  console.log(`  v2数据完整: ${v2DataComplete ? '✓' : '✗'}`);

  console.log('\n▶ 第10步: 仅导出版本 1');
  r = await request(`/api/forms/${formId}/export?format=json&version=1`);
  console.log(`  导出模式: ${r.data.export_mode}`);
  console.log(`  提交数: ${r.data.submissions.length} (应为3)`);
  const onlyV1 = r.data.submissions.every(s => s.版本 === 'v1');
  console.log(`  仅含v1: ${onlyV1 ? '✓' : '✗'}`);

  console.log('\n========== 统计功能测试 ==========');

  console.log('\n▶ 第11步: 汇总统计');
  r = await request(`/api/forms/${formId}/analytics`);
  const d = r.data.data;
  console.log(`  总提交数: ${d.total_submissions} (应为5)`);
  const genderStat = d.option_statistics.find(s => s.label === '您的性别');
  console.log(`  性别作答数: ${genderStat.total_answered} (应为5)`);
  console.log(`  跨版本统计: ${genderStat.total_answered === 5 ? '✓' : '✗'}`);

  console.log('\n▶ 第12步: 仅统计 v1');
  r = await request(`/api/forms/${formId}/analytics?version=1`);
  console.log(`  v1提交数: ${r.data.data.total_submissions} (应为3)`);
  console.log(`  v1字段数: ${r.data.data.option_statistics.length} (应为3)`);

  console.log('\n▶ 第13步: 仅统计 v2');
  r = await request(`/api/forms/${formId}/analytics?version=2`);
  console.log(`  v2提交数: ${r.data.data.total_submissions} (应为2)`);
  const ageStat = r.data.data.option_statistics.find(s => s.label === '年龄段');
  console.log(`  年龄段(新字段)作答: ${ageStat ? ageStat.total_answered : 0} (应为2)`);

  console.log('\n========== 所有测试完成 ==========');
}

setTimeout(() => {
  test().catch(e => console.error('测试出错:', e.message, e.stack));
}, 1500);
