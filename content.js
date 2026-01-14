let hoverBox = null;
let isSelecting = false;
let currentContextSelector = null; // 用于相对定位

// 初始化 Overlay
function createHoverBox() {
  if (hoverBox) return;
  hoverBox = document.createElement('div');
  hoverBox.id = 'scraper-overlay';
  document.body.appendChild(hoverBox);
}

// --- 核心算法：生成优化后的选择器 ---
function getOptimalSelector(element, rootSelector) {
  // 1. 获取 Root Element (如果存在) 作为边界
  let rootElement = null;
  if (rootSelector) {
    // 尝试在页面上找到该 Root 元素。注意：这里只取第一个匹配的作为参考上下文
    // 实际场景中，鼠标点击的那个元素肯定在某个 Root 实例内。
    // 为了更精准，我们应该向上查找最近的匹配 Root 的祖先。
    rootElement = element.closest(rootSelector);
  }

  if (rootElement === element) return ""; // 点击的就是 Root 自身（虽然不太可能，作为容错）

  const path = [];
  let current = element;

  while (current) {
    // A. 边界检查：如果到达 Root 元素，停止
    if (rootElement && current === rootElement) {
      break; 
    }
    // B. 边界检查：如果到达 Document，停止
    if (current === document.body || current === document.documentElement) {
      path.unshift(current.tagName.toLowerCase());
      break; 
    }

    // C. 尝试生成当前节点的唯一标识
    let selector = current.tagName.toLowerCase();
    
    // 1. 优先使用 ID (绝对定位)
    // 注意：如果在 List 模式下，ID 通常不唯一（每个卡片里都有 id="price" 是不规范但在 Web 中常见的）
    // 所以如果是 Relative 模式 (rootElement 存在)，我们要小心使用 ID，除非确认它在 Root 内部也是唯一的？
    // 简化策略：如果有 ID 且 ID 在页面唯一，用 ID。
    if (current.id) {
      selector = '#' + current.id;
      path.unshift(selector);
      // 如果 ID 全局唯一，直接返回结果，不再向上查找
      // 但如果是列表模式，我们需要的是类名而非特定 ID，这里是个权衡。
      // 策略：如果处于 Root 模式，尽量避免使用 ID，除非没得选。
      if (!rootElement) break; 
    } else {
      // 2. 尝试使用 Class
      if (current.className && typeof current.className === 'string' && current.className.trim() !== '') {
        // 过滤掉一些无用的框架类名 (可选)
        const classes = current.className.trim().split(/\s+/).join('.');
        const classSelector = `${current.tagName.toLowerCase()}.${classes}`;
        
        // 关键优化：检查该 Class 在上下文(Context)中是否唯一
        const context = rootElement || document;
        const matches = context.querySelectorAll(classSelector);
        
        if (matches.length === 1 && matches[0] === current) {
          // 在当前范围内唯一！直接使用这个 Class，停止向上查找
          path.unshift('.' + classes); // 省略 tagName 使其更短
          break;
        } else {
          selector = classSelector; // 不唯一，暂且加上，继续向上找父级限定
        }
      }

      // 3. 使用 nth-of-type 处理同级元素
      let parent = current.parentNode;
      if (parent) {
        const siblings = parent.children;
        if (siblings.length > 1) {
          let index = 1;
          for (let i = 0; i < siblings.length; i++) {
            if (siblings[i] === current) break;
            if (siblings[i].tagName === current.tagName) index++;
          }
          // 如果同级没有相同 Tag，不需要 nth-of-type
          // 这里简化处理：总是加上 nth-of-type 以防万一，或者更复杂的判断
          if (index > 1 || parent.querySelectorAll(selector).length > 1) {
             selector += `:nth-of-type(${index})`;
          }
        }
      }
    }
    
    path.unshift(selector);
    current = current.parentNode;
  }

  return path.join(" > ");
}


// --- 交互逻辑 ---

document.addEventListener('mouseover', (e) => {
  if (!isSelecting) return;
  if (e.target.id === 'scraper-overlay') return;
  
  createHoverBox();
  const rect = e.target.getBoundingClientRect();
  hoverBox.style.display = 'block';
  hoverBox.style.top = (window.scrollY + rect.top) + 'px';
  hoverBox.style.left = (window.scrollX + rect.left) + 'px';
  hoverBox.style.width = rect.width + 'px';
  hoverBox.style.height = rect.height + 'px';
}, true); // Use capture to ensure we get the event

document.addEventListener('click', (e) => {
  if (!isSelecting) return;
  e.preventDefault();
  e.stopPropagation();

  // 生成选择器
  const selector = getOptimalSelector(e.target, currentContextSelector);
  
  console.log("Generated Selector:", selector);

  // 保存并通知 Popup
  chrome.storage.local.set({ 'tempSelector': selector }, () => {
    isSelecting = false;
    hoverBox.style.display = 'none';
    alert("已选择！请重新打开插件查看。");
  });
}, true);


// --- 抓取逻辑 (支持属性配置) ---

function extractValue(element, attr) {
  if (!element) return "";
  
  switch (attr) {
    case 'innerText': return element.innerText.trim();
    case 'innerHTML': return element.innerHTML.trim();
    case 'href': return element.href || element.getAttribute('href') || "";
    case 'src': return element.src || element.getAttribute('src') || "";
    case 'value': return element.value || "";
    default: return element.getAttribute(attr) || "";
  }
}
function scrapeData(config) {
  const results = [];
  let items = [document];

  // 1. 确定遍历范围 (Root)
  if (config.rootSelector) {
    try {
      items = document.querySelectorAll(config.rootSelector);
    } catch(e) { 
      console.error("Invalid Root Selector", e); 
      return []; 
    }
  }

  // 2. 遍历每一项
  items.forEach(item => {
    const rowData = {};
    let hasData = false;

    config.fields.forEach(field => {
      let el = null;
      
      // --- 修改开始：支持空 selector ---
      const selector = field.selector ? field.selector.trim() : "";
      
      if (selector === "") {
        // 如果选择器为空，直接抓取 Root 元素自身 (或当前上下文元素)
        el = item;
      } else {
        // 否则执行常规查找
        try {
          if (config.rootSelector) {
            // 列表模式：在当前 item 下查找
            el = item.querySelector(selector);
          } else {
            // 单页模式：在全文查找
            el = document.querySelector(selector);
          }
        } catch(e) {
          // 忽略无效选择器错误
        }
      }
      // --- 修改结束 ---
      // 3. 根据配置的 attr 提取数据
      const val = extractValue(el, field.attr);
      rowData[field.name] = val;
      if (val) hasData = true;
    });

    if (hasData) results.push(rowData);
  });

  return results;
}

// --- 消息监听 ---
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "startSelection") {
    isSelecting = true;
    // 如果是选 Child，Popup 会把 Root 选择器传过来
    currentContextSelector = msg.contextSelector; 
    createHoverBox();
  } 
  else if (msg.action === "scrape") {
    const data = scrapeData(msg.config);
    sendResponse({ data });
  }
});