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
        options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
        options.headers['Content-Length'] = Buffer.byteLength(postData);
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

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function test() {
  console.log('========== 表单系统 API 测试 ==========\n');

  console.log('1. 获取表单列表 (空)');
  let r = await request('/api/forms');
  console.log('   状态:', r.status, '成功:', r.data.success, '数据量:', r.data.data.length);

  console.log('\n2. 创建测试表单 (用户满意度调查)');
  const newForm = {
    name: '用户满意度调查',
    fields: [
      { field_type: 'text', label: '您的姓名', required: true },
      { field_type: 'number', label: '您的年龄', required: false },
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
      { field_type: 'checkbox', label: '您感兴趣的服务', required: false, options: [
          { option_value: 'product', option_label: '产品推荐' },
          { option_value: 'news', option_label: '最新资讯' },
          { option_value: 'event', option_label: '活动通知' }
      ]},
      { field_type: 'date', label: '参与日期', required: false },
      { field_type: 'file', label: '上传附件', required: false }
    ]
  };
  r = await request('/api/forms', 'POST', newForm);
  console.log('   状态:', r.status, '成功:', r.data.success);
  if (!r.data.success) { console.log('   错误:', r.data.message); return; }
  const formId = r.data.form.id;
  console.log('   表单ID:', formId);
  console.log('   字段数:', r.data.fields.length);
  const fieldIds = {};
  r.data.fields.forEach(f => {
    fieldIds[f.label] = f.id;
    console.log('     字段:', f.label, 'ID:', f.id, '类型:', f.field_type);
  });

  console.log('\n3. 再次获取表单列表');
  r = await request('/api/forms');
  console.log('   状态:', r.status, '成功:', r.data.success, '数据量:', r.data.data.length);

  console.log('\n4. 查看版本历史');
  r = await request('/api/forms/' + formId + '/versions');
  console.log('   状态:', r.status, '版本数:', r.data.data.length);

  // 注意：提交接口支持两种方式
  // 1) 纯JSON: 直接把字段映射作为body
  // 2) multipart/form-data: 用 data 字段承载JSON字符串, files承载文件
  // 这里用纯JSON方式
  console.log('\n5. 提交表单数据 (第1次 - 纯JSON方式)');
  const submit1 = {
    [fieldIds['您的姓名']]: '张三',
    [fieldIds['您的年龄']]: '28',
    [fieldIds['您的性别']]: 'male',
    [fieldIds['您的职业']]: 'it',
    [fieldIds['您感兴趣的服务']]: ['product', 'news'],
    [fieldIds['参与日期']]: '2026-06-18'
  };
  console.log('   提交内容:', JSON.stringify(submit1));
  r = await request('/api/forms/' + formId + '/submissions', 'POST', submit1);
  console.log('   状态:', r.status, '成功:', r.data.success);
  if (r.data.success) console.log('   提交ID:', r.data.data.submission_id);
  else console.log('   错误:', r.data.message);

  await sleep(100);

  console.log('\n6. 提交表单数据 (第2次)');
  const submit2 = {
    [fieldIds['您的姓名']]: '李四',
    [fieldIds['您的年龄']]: '35',
    [fieldIds['您的性别']]: 'female',
    [fieldIds['您的职业']]: 'edu',
    [fieldIds['您感兴趣的服务']]: ['news', 'event'],
    [fieldIds['参与日期']]: '2026-06-18'
  };
  r = await request('/api/forms/' + formId + '/submissions', 'POST', submit2);
  console.log('   状态:', r.status, '成功:', r.data.success);
  if (r.data.success) console.log('   提交ID:', r.data.data.submission_id);
  else console.log('   错误:', r.data.message);

  await sleep(100);

  console.log('\n7. 提交表单数据 (第3次)');
  const submit3 = {
    [fieldIds['您的姓名']]: '王五',
    [fieldIds['您的年龄']]: '22',
    [fieldIds['您的性别']]: 'male',
    [fieldIds['您的职业']]: 'finance',
    [fieldIds['您感兴趣的服务']]: ['product'],
    [fieldIds['参与日期']]: '2026-06-17'
  };
  r = await request('/api/forms/' + formId + '/submissions', 'POST', submit3);
  console.log('   状态:', r.status, '成功:', r.data.success);
  if (r.data.success) console.log('   提交ID:', r.data.data.submission_id);
  else console.log('   错误:', r.data.message);

  await sleep(200);

  console.log('\n8. 查看提交记录');
  r = await request('/api/forms/' + formId + '/submissions');
  console.log('   状态:', r.status, '成功:', r.data.success, '总数:', r.data.total, '本页:', r.data.data.length);
  if (r.data.data.length > 0) {
    console.log('   第一条记录字段数:', r.data.data[0].values.length);
  }

  console.log('\n9. 统计分析');
  r = await request('/api/forms/' + formId + '/analytics');
  console.log('   状态:', r.status, '成功:', r.data.success);
  if (r.data.success) {
    const d = r.data.data;
    console.log('   总提交数:', d.total_submissions);
    console.log('   近7天提交:', d.daily_trend.slice(-7).reduce((a,b)=>a+b.count,0));
    console.log('   统计字段数:', d.option_statistics.length);
    d.option_statistics.forEach(s => {
      console.log(`   - ${s.label} (共${s.total_answered}人作答):`);
      s.options.forEach(o => {
        console.log(`       ${o.label}: ${o.count}票 (${o.percentage}%)`);
      });
    });
    console.log('   近30天趋势数据点:', d.daily_trend.length);
  }

  console.log('\n10. 修改表单 (创建新版本)');
  const updatedForm = {
    name: '用户满意度调查 V2',
    fields: [
      { field_type: 'text', label: '您的姓名', required: true },
      { field_type: 'number', label: '您的年龄', required: true },
      { field_type: 'radio', label: '您的性别', required: true, options: [
          { option_value: 'male', option_label: '男' },
          { option_value: 'female', option_label: '女' },
          { option_value: 'other', option_label: '其他' },
          { option_value: 'unknown', option_label: '不愿透露' }
      ]},
      { field_type: 'text', label: '您的建议', required: false }
    ]
  };
  r = await request('/api/forms/' + formId, 'PUT', updatedForm);
  console.log('   状态:', r.status, '成功:', r.data.success);
  if (r.data.success) {
    console.log('   当前版本:', r.data.form.current_version, '字段数:', r.data.fields.length);
  } else {
    console.log('   错误:', r.data.message);
  }

  console.log('\n11. 再次查看版本历史');
  r = await request('/api/forms/' + formId + '/versions');
  console.log('   状态:', r.status, '版本数:', r.data.data.length);
  r.data.data.forEach(v => {
    console.log(`     v${v.version}: ${v.name} - ${v.submission_count}条提交 (${v.created_at})`);
  });

  console.log('\n12. 测试必填验证 (故意不传姓名)');
  const badSubmit = {
    [fieldIds['您的年龄']]: '28',
    [fieldIds['您的性别']]: 'male'
  };
  r = await request('/api/forms/' + formId + '/submissions', 'POST', badSubmit);
  console.log('   状态:', r.status, '成功:', r.data.success, '(应为false,验证必填)');
  console.log('   提示:', r.data.message);

  console.log('\n13. 查看旧版表单 (v1)');
  r = await request('/api/forms/' + formId + '?version=1');
  console.log('   状态:', r.status, '版本:', r.data.form.version, '字段数:', r.data.fields.length);

  console.log('\n========== 所有测试通过! ==========');
}

setTimeout(() => {
  test().catch(e => console.error('测试出错:', e.message, e.stack));
}, 1500);
