(() => {
  try {
    document.documentElement.classList.add('traeloader-liquid-glass');
    console.log('[TraeLoader] 液态玻璃主题已生效');
  } catch (e) {
    // 非 DOM 环境忽略
  }
})();
