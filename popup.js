document.addEventListener('DOMContentLoaded', async () => {
  const fieldsContainer = document.getElementById('fields-container');
  const rootInput = document.getElementById('root-selector');
  const fileInputConfig = document.getElementById('file-input-config'); // 新增
  let scrapedData = [];

  // --- 初始化：从 Storage 恢复状态 ---
  await loadInitialState();

  // --- 事件绑定 ---
  
  // Root, Add Field, Clear, Scrape, Export CSV ... (保持原有的监听器不变)
  rootInput.addEventListener('input', saveConfig);
  document.getElementById('btn-select-root').addEventListener('click', () => startSelection('root'));
  
  document.getElementById('btn-add-field').addEventListener('click', () => {
    addField(); 
    saveConfig();
  });

  document.getElementById('btn-clear').addEventListener('click', () => {
    if(confirm('确定清空所有配置吗？')) {
        chrome.storage.local.clear();
        location.reload();
    }
  });

  document.getElementById('btn-scrape').addEventListener('click', () => {
    const config = getConfigFromUI();
    sendMessageToContent({ action: "scrape", config }, (response) => {
      if (response && response.data) {
        scrapedData = response.data;
        displayResults(scrapedData);
        document.getElementById('btn-export').disabled = false;
      }
    });
  });

  document.getElementById('btn-export').addEventListener('click', () => {
    if(!scrapedData.length) return;
    downloadCSV(scrapedData);
  });

  // --- 新增：配置导入导出事件 ---

  // 1. 导出配置 (JSON)
  document.getElementById('btn-export-config').addEventListener('click', () => {
    const config = getConfigFromUI();
    const jsonStr = JSON.stringify(config, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = 'scraper_config.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  // 2. 导入配置 (点击按钮触发隐藏的 input)
  document.getElementById('btn-import-config').addEventListener('click', () => {
    fileInputConfig.value = ''; // 清空以允许重复选择同一文件
    fileInputConfig.click();
  });

  // 3. 处理文件选择
  fileInputConfig.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const config = JSON.parse(event.target.result);
        if (config && Array.isArray(config.fields)) {
            // 渲染并保存
            renderConfigToUI(config);
            saveConfig(); 
            alert('配置导入成功！');
        } else {
            alert('无效的配置文件格式');
        }
      } catch (err) {
        alert('解析 JSON 失败: ' + err.message);
      }
    };
    reader.readAsText(file);
  });


  // --- 核心功能函数 ---

  function startSelection(type, index = null) {
    const currentRoot = rootInput.value;
    chrome.storage.local.set({ 
      'selectionState': { type, index, pickingRoot: currentRoot } 
    }, () => {
      sendMessageToContent({ 
        action: "startSelection", 
        contextSelector: (type === 'field' ? currentRoot : null) 
      });
      window.close();
    });
  }

  function addField(data = {}) {
    const div = document.createElement('div');
    div.className = 'row field-row';
    
    const name = data.name || 'Field_' + (fieldsContainer.children.length + 1);
    const selector = data.selector || '';
    const attr = data.attr || 'innerText';

    div.innerHTML = `
      <input type="text" class="field-name" placeholder="Name" value="${name}">
      <input type="text" class="field-selector" placeholder="Selector" value="${selector}">
      <select class="field-attr">
        <option value="innerText" ${attr==='innerText'?'selected':''}>Text</option>
        <option value="innerHTML" ${attr==='innerHTML'?'selected':''}>HTML</option>
        <option value="href" ${attr==='href'?'selected':''}>Link</option>
        <option value="src" ${attr==='src'?'selected':''}>Img Src</option>
        <option value="value" ${attr==='value'?'selected':''}>Value</option>
        <option value="data-id" ${attr==='data-id'?'selected':''}>Data-ID</option>
      </select>
      <button class="secondary btn-pick" title="Pick">🖱️</button>
      <button class="danger btn-remove" title="Remove">×</button>
    `;

    div.querySelectorAll('input, select').forEach(el => el.addEventListener('change', saveConfig));
    div.querySelectorAll('input').forEach(el => el.addEventListener('input', saveConfig));

    div.querySelector('.btn-remove').addEventListener('click', () => {
      div.remove();
      saveConfig();
    });

    div.querySelector('.btn-pick').addEventListener('click', () => {
      const index = Array.from(fieldsContainer.children).indexOf(div);
      startSelection('field', index);
    });

    fieldsContainer.appendChild(div);
  }

  function getConfigFromUI() {
    const rootSelector = rootInput.value;
    const fields = [];
    document.querySelectorAll('.field-row').forEach(row => {
      fields.push({
        name: row.querySelector('.field-name').value,
        selector: row.querySelector('.field-selector').value,
        attr: row.querySelector('.field-attr').value
      });
    });
    return { rootSelector, fields };
  }

  // --- 逻辑重构：统一使用 renderConfigToUI ---

  function renderConfigToUI(config) {
    // 1. 设置 Root
    rootInput.value = config.rootSelector || '';
    
    // 2. 清空并重新生成 Fields
    fieldsContainer.innerHTML = '';
    if (config.fields && config.fields.length > 0) {
        config.fields.forEach(f => addField(f));
    } else {
        // 如果为空，至少保留一个空行
        addField({name: 'Title'});
    }
  }

  function saveConfig() {
    const config = getConfigFromUI();
    chrome.storage.local.set({ 'savedConfig': config });
  }

  async function loadInitialState() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['savedConfig', 'selectionState', 'tempSelector'], (res) => {
        
        // 1. 恢复配置
        if (res.savedConfig) {
            renderConfigToUI(res.savedConfig);
        } else {
            addField({name: 'Title'}); // 首次使用
        }

        // 2. 检查是否有刚刚选好的元素需要回填
        if (res.tempSelector && res.selectionState) {
          const { type, index } = res.selectionState;
          
          if (type === 'root') {
            rootInput.value = res.tempSelector;
          } else if (type === 'field' && index !== null) {
            const rows = fieldsContainer.children;
            if (rows[index]) {
              rows[index].querySelector('.field-selector').value = res.tempSelector;
            }
          }
          
          chrome.storage.local.remove(['tempSelector', 'selectionState']);
          saveConfig();
        }
        resolve();
      });
    });
  }

  // --- 通用工具 ---
  
  function displayResults(data) {
    if (!data || data.length === 0) {
      document.getElementById('results-area').innerHTML = '<p style="padding:5px">No data found.</p>';
      return;
    }
    const headers = Object.keys(data[0]);
    let html = '<table><thead><tr>';
    headers.forEach(h => html += `<th>${h}</th>`);
    html += '</tr></thead><tbody>';
    data.forEach(row => {
      html += '<tr>';
      headers.forEach(h => html += `<td title="${row[h]}">${(row[h]||'').toString().slice(0, 50)}</td>`);
      html += '</tr>';
    });
    html += '</tbody></table>';
    document.getElementById('results-area').innerHTML = html;
  }

  function sendMessageToContent(message, callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, message, callback);
    });
  }

  function downloadCSV(data) {
    const headers = Object.keys(data[0]);
    const csvRows = [];
    csvRows.push(headers.join(','));
    for (const row of data) {
      const values = headers.map(header => {
        const escaped = ('' + (row[header] || '')).replace(/"/g, '\\"');
        return `"${escaped}"`;
      });
      csvRows.push(values.join(','));
    }
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'data.csv';
    a.click();
  }
});