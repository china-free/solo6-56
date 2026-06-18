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

  console.log('▶ 第1步: 创建 v1 表单 (含性别单选、职业下拉、兴趣多选3个选项字段)');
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
  console.log('  ✓ 表单创建成功, ID:', formId);
  for (const f of r.data.fields) v1Fields[f.label] = f.id;
  console.log('  v1字段数:', r.data.fields.length);
  console.log('  字段:', Object.keys(v1Fields).join(', '));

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
    if (r.data.success) console.log(`  ✓ 第${i+1}条提交成功: ${r.data.data.submission_id}`);
    else console.log(`  ✗ 第${i+1}条提交失败:`, r.data.message);
  }

  console.log('\n▶ 第3步: 修改表单，升级到 v2');
  console.log('  变化: 性别增加"其他"选项, 职业增加"金融", 移除"音乐"兴趣, 新增"年龄段"字段');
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
  console.log('  ✓ 表单已升级到 v' + r.data.form.current_version);
  for (const f of r.data.fields) v2Fields[f.label] = f.id;
  console.log('  v2字段数:', r.data.fields.length);
  console.log('  字段:', Object.keys(v2Fields).join(', '));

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
    if (r.data.success) console.log(`  ✓ 第${i+1}条提交成功: ${r.data.data.submission_id}`);
    else console.log(`  ✗ 第${i+1}条提交失败:`, r.data.message);
  }

  console.log('\n========== 导出功能测试 ==========');

  console.log('\n▶ 第5步: 导出全部版本 (默认) - 验证字段并集');
  r = await request(`/api/forms/${formId}/export?format=json`);
  if (r.data && r.data.form) {
    console.log('  ✓ 导出成功');
    console.log('  导出模式:', r.data.export_mode);
    console.log('  字段数:', r.data.field_count);
    console.log('  提交数:', r.data.submissions.length);
    console.log('  字段列表:');
    const firstRowKeys = Object.keys(r.data.submissions[0] || {});
    firstRowKeys.forEach(k => {
      if (k !== '提交ID' && k !== '提交时间' && k !== '版本' && k !== '版本名称') {
        console.log('    -', k);
      }
    });
    
    const v1Subs = r.data.submissions.filter(s => s.版本 === 'v1');
    const v2Subs = r.data.submissions.filter(s => s.版本 === 'v2');
    console.log(`  v1提交: ${v1Subs.length}条, v2提交: ${v2Subs.length}条`);
    
    console.log('  v1数据完整性检查:');
    const v1Sub = v1Subs[0];
    const hasV1Gender = v1Sub['您的性别(radio)'] !== '';
    const hasV1Job = v1Sub['您的职业(select)'] !== '';
    const hasV1Interest = v1Sub['您感兴趣的(checkbox)'] !== '';
    console.log(`    性别字段有值: ${hasV1Gender ? '✓' : '✗'}`);
    console.log(`    职业字段有值: ${hasV1Job ? '✓' : '✗'}`);
    console.log(`    兴趣字段有值: ${hasV1Interest ? '✓' : '✗'}`);
    
    console.log('  v2数据完整性检查:');
    const v2Sub = v2Subs[0];
    const hasV2Gender = v2Sub['您的性别(radio)'] !== '';
    const hasV2Age = v2Sub['年龄段(radio)'] !== '';
    const hasV2Interest = v2Sub['您感兴趣的(checkbox)'] !== '';
    console.log(`    性别字段有值: ${hasV2Gender ? '✓' : '✗'}`);
    console.log(`    年龄段(新字段)有值: ${hasV2Age ? '✓' : '✗'}`);
    console.log(`    兴趣字段有值: ${hasV2Interest ? '✓' : '✗'}`);

    const allGood = hasV1Gender && hasV1Job && hasV1Interest && hasV2Gender && hasV2Age && hasV2Interest;
    console.log(`  导出数据一致性: ${allGood ? '✓ 全部通过' : '✗ 存在问题'}`);
  }

  console.log('\n▶ 第6步: 仅导出版本 1');
  r = await request(`/api/forms/${formId}/export?format=json&version=1`);
  if (r.data && r.data.form) {
    console.log('  ✓ 导出成功');
    console.log('  导出模式:', r.data.export_mode);
    console.log('  字段数:', r.data.field_count);
    console.log('  提交数:', r.data.submissions.length);
    console.log('  字段列表:');
    const firstRowKeys = Object.keys(r.data.submissions[0] || {});
    firstRowKeys.forEach(k => {
      if (k !== '提交ID' && k !== '提交时间' && k !== '版本' && k !== '版本名称') {
        console.log('    -', k);
      }
    });
    const v1Count = r.data.submissions.filter(s => s.版本 === 'v1').length;
    console.log(`  仅含v1提交: ${v1Count === 3 ? '✓ 正确 (3条)' : '✗ 不正确'}`);
  }

  console.log('\n========== 统计功能测试 ==========');

  console.log('\n▶ 第7步: 汇总统计 (全部版本)');
  r = await request(`/api/forms/${formId}/analytics`);
  if (r.data.success) {
    const d = r.data.data;
    console.log('  ✓ 统计成功');
    console.log('  总提交数:', d.total_submissions, '(应为5)');
    console.log('  版本数:', d.by_version.length, '(应为2)');
    
    d.by_version.forEach(v => {
      console.log(`    v${v.version} (${v.name}): ${v.submission_count}条提交, ${v.option_statistics.length}个统计字段`);
    });

    console.log('  汇总统计字段数:', d.option_statistics.length);
    d.option_statistics.forEach(s => {
      console.log(`    - ${s.label} (${s.field_type}): ${s.total_answered}人作答`);
      s.options.forEach(o => {
        console.log(`      ${o.label}: ${o.count}票 (${o.percentage}%)`);
      });
    });

    const genderStat = d.option_statistics.find(s => s.label === '您的性别');
    const totalAnswered = genderStat ? genderStat.total_answered : 0;
    console.log(`  性别字段总作答数: ${totalAnswered} (应为5)`);
    console.log(`  统计数据一致性: ${totalAnswered === 5 ? '✓ 跨版本统计正确' : '✗ 存在问题'}`);

    const interestStat = d.option_statistics.find(s => s.label === '您感兴趣的');
    if (interestStat) {
      console.log('  兴趣选项(跨版本合并):');
      interestStat.options.forEach(o => {
        console.log(`    ${o.label}: ${o.count}票`);
      });
      const hasTech = interestStat.options.some(o => o.value === 'tech');
      const hasTravel = interestStat.options.some(o => o.value === 'travel');
      const hasMusic = interestStat.options.some(o => o.value === 'music');
      console.log(`  含科技选项: ${hasTech ? '✓' : '✗'}`);
      console.log(`  含旅游选项: ${hasTravel ? '✓' : '✗'}`);
      console.log(`  含音乐选项(v1独有): ${hasMusic ? '✓' : '✗'}`);
    }
  }

  console.log('\n▶ 第8步: 仅统计版本 1');
  r = await request(`/api/forms/${formId}/analytics?version=1`);
  if (r.data.success) {
    const d = r.data.data;
    console.log('  ✓ 统计成功');
    console.log('  总提交数:', d.total_submissions);
    console.log('  选项统计字段:', d.option_statistics.length);
    const genderStat = d.option_statistics.find(s => s.label === '您的性别');
    console.log(`  性别作答数: ${genderStat ? genderStat.total_answered : 0} (应为3)`);
    console.log(`  v1独立统计: ${genderStat && genderStat.total_answered === 3 ? '✓ 正确' : '✗ 不正确'}`);
  }

  console.log('\n▶ 第9步: 仅统计版本 2');
  r = await request(`/api/forms/${formId}/analytics?version=2`);
  if (r.data.success) {
    const d = r.data.data;
    console.log('  ✓ 统计成功');
    console.log('  总提交数:', d.total_submissions);
    console.log('  选项统计字段:', d.option_statistics.length);
    const ageStat = d.option_statistics.find(s => s.label === '年龄段');
    console.log(`  年龄段(新字段)作答数: ${ageStat ? ageStat.total_answered : 0} (应为2)`);
    console.log(`  v2独有字段统计: ${ageStat && ageStat.total_answered === 2 ? '✓ 正确' : '✗ 不正确'}`);
  }

  console.log('\n========== 所有测试完成 ==========');
}

setTimeout(() => {
  test().catch(e => console.error('测试出错:', e.message, e.stack));
}, 1500);
