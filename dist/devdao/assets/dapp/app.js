// ============ DAPP 应用脚本（独立，不依赖 common） ============

// ================================================================
// 配置
// ================================================================
const CONFIG = {
  stakingContract: '0x8aEDd13e3D4b3B03a6291C8E3Cbb2333fc54232c',
  devToken: '0x950Bb8Cb6CC140b76818FABE463289EA88888888',
  pair: '0xbe432d066ee1c664fc28ee7263a44edfbfb1e1ed',
  chainId: 56,
  chainName: 'BSC',
  rpcUrl: 'https://bsc-dataseed.binance.org/',
  explorerUrl: 'https://bscscan.com/',
  nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
};

// ================================================================
// 钱包签名鉴权：连上即签，签后才能用
// ================================================================
const AUTH = {
  sessionKey: 'devdao_wallet_sig',
  validMs: 12 * 3600 * 1000,
  messagePrefix: 'DevDao DApp 登录'
};

let walletSignature = null;

function loadSigSession() {
  try {
    const raw = sessionStorage.getItem(AUTH.sessionKey);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s.signedAt || Date.now() - s.signedAt > AUTH.validMs) {
      sessionStorage.removeItem(AUTH.sessionKey);
      return null;
    }
    if (!s.address || !s.signature || !s.message) return null;
    return s;
  } catch { return null; }
}

function saveSigSession(sig) {
  sessionStorage.setItem(AUTH.sessionKey, JSON.stringify(sig));
}

function clearSigSession() {
  sessionStorage.removeItem(AUTH.sessionKey);
  walletSignature = null;
}

function buildSignMessage(address) {
  const nonce = 'devdao-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  return `${AUTH.messagePrefix}\n\n地址: ${address}\nNonce: ${nonce}\n签发时间: ${new Date().toISOString()}`;
}

async function requestWalletSignature(address) {
  const message = buildSignMessage(address);

  let signature;
  try {
    signature = await window.ethereum.request({
      method: 'personal_sign',
      params: [message, address]
    });
  } catch (e) {
    if (e && e.code === 4001) throw new Error('你取消了签名');
    throw new Error('签名失败: ' + ((e && e.message) || e));
  }

  const recovered = ethers.verifyMessage(message, signature).toLowerCase();
  if (recovered !== address.toLowerCase()) {
    throw new Error('签名地址不匹配');
  }

  const sig = {
    address: address.toLowerCase(),
    signature,
    message,
    signedAt: Date.now()
  };
  walletSignature = sig;
  saveSigSession(sig);
  return sig;
}

async function ensureWalletSigned(address) {
  const cached = loadSigSession();
  if (cached && cached.address === address.toLowerCase()) {
    walletSignature = cached;
    return cached;
  }
  return await requestWalletSignature(address);
}

async function requireSignature() {
  if (!userAddress) throw new Error('请先连接钱包');
  if (walletSignature && walletSignature.address === userAddress.toLowerCase()) {
    return walletSignature;
  }
  return await requestWalletSignature(userAddress);
}

// ===== UUSD 代币 ABI =====
const UUSD_ABI = [
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function decimals() external view returns (uint8)",
  "function balanceOf(address) external view returns (uint256)"
];

// ===== 质押合约 ABI =====
const STAKING_ABI = [
  "function MIN_STAKE_UUSD() view returns (uint256)",
  "function MAX_STAKE_UUSD() view returns (uint256)",
  "function PRODUCT_15() view returns (uint256)",
  "function PRODUCT_30() view returns (uint256)",
  "function DURATION_15() view returns (uint256)",
  "function DURATION_30() view returns (uint256)",
  "function DAILY_RATE_15_BP() view returns (uint256)",
  "function DAILY_RATE_30_BP() view returns (uint256)",
  "function RATE_15_BP() view returns (uint256)",
  "function RATE_30_BP() view returns (uint256)",
  "function DEAD() view returns (address)",
  "function FUNDER_BURN_ADDRESS() view returns (address)",
  "function uusd() view returns (address)",
  "function dev() view returns (address)",
  "function router() view returns (address)",
  "function collectionWallet() view returns (address)",
  "function bottomCollectionWallet() view returns (address)",
  "function foundation() view returns (address)",
  "function serverSigner() view returns (address)",
  "function settlementReserve() view returns (address)",
  "function funder() view returns (address)",
  "function pendingFunder() view returns (address)",
  "function managementRenounced() view returns (bool)",
  "function uusdDecimals() view returns (uint8)",
  "function minStakeAmount() view returns (uint256)",
  "function maxStakeAmount() view returns (uint256)",
  "function nextOrderId() view returns (uint256)",
  "function getOrder(uint256) view returns (tuple(uint256 id, address user, uint256 principal, uint8 product, uint256 startTime, uint256 endTime, uint256 computility, uint256 profitBasis, uint256 collectionAmount, uint256 previousOrderId, uint256 nextOrderId, uint256 redeemedAt, bool settled, uint8 status))",
  "function userOrderIds(address, uint256) view returns (uint256)",
  "function computilityBalances(address) view returns (uint256)",
  "function computilityBalanceOf(address) view returns (uint256)",
  "function deposit(uint256 amount, uint8 product, uint256 minDevOut, uint256 minLpOut, uint256 deadline)",
  "function redeem(uint256 orderId, uint256 maxDevIn, uint256 deadline)",
  "function reinvest(uint256 orderId, uint8 product, uint256 minDevOut, uint256 minLpOut, uint256 deadline)",
  "function settleProfit(uint256 orderId, uint256 maxDevIn)",
  "event Staked(address indexed user, uint256 indexed orderId, uint8 product, uint256 principal, uint256 startTime, uint256 endTime)",
  "event Redeemed(address indexed user, uint256 indexed orderId, uint256 principalReturned, uint256 yieldRetained, uint256 redeemedAt)",
  "event Reinvested(address indexed user, uint256 indexed orderId, uint256 indexed newOrderId, uint8 product, uint256 principal)",
];

const PAIR_ABI = [
  "function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
];

// ================================================================
// 全局状态
// ================================================================
let provider, signer, stakingContract;
let userAddress = null;
let allOrders = [];
let currentFilter = 'all';
let isConnected = false;
let lastError = '无';
let uusdAddress = null;
let devAddress = null;
let pairAddress = CONFIG.pair;
let uusdContract = null;
let uusdAllowance = 0n;
let selectedProduct = 0;
let uusdDecimals = 18;

const OrderStatus = { None: 0, Staking: 1, Redeemed: 2, Reinvested: 3 };

const $ = id => document.getElementById(id);

// ================================================================
// Toast
// ================================================================
function showToast(title, msg, type = 'info') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `
    <div class="toast-title">${title}</div>
    <div class="toast-msg">${msg}</div>
    <button class="toast-close" onclick="this.parentElement.remove()">×</button>
  `;
  container.appendChild(el);
  setTimeout(() => el.remove(), 6000);
}

// ================================================================
// 工具函数
// ================================================================
function formatEther(val, decimals = 18) {
  if (!val) return '0';
  return parseFloat(ethers.formatUnits(val, decimals)).toFixed(2);
}

function formatTime(ts) {
  if (!ts || ts === '0') return '--';
  const d = new Date(Number(ts) * 1000);
  return d.toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });
}

function getStatusText(status) {
  return { 0:'不存在', 1:'质押中', 2:'已赎回', 3:'已复投' }[status] || '未知';
}

function getStatusClass(status) {
  return { 0:'none', 1:'staking', 2:'redeemed', 3:'reinvested' }[status] || '';
}

function getProductText(product) {
  return product === 0 ? '15天' : '30天';
}

function shortenAddress(addr) {
  if (!addr) return '';
  return addr.slice(0, 2) + '...' + addr.slice(-6);
}

function isValidAddress(address) {
  return address && address.length === 42 && address.startsWith('0x');
}

// ================================================================
// 订单解析
// ================================================================
function parseOrder(raw) {
  if (!raw) return null;
  try {
    return {
      id: Number(raw.id ?? raw[0] ?? 0),
      user: raw.user ?? raw[1] ?? '0x0000000000000000000000000000000000000000',
      principal: raw.principal ?? raw[2] ?? 0n,
      product: Number(raw.product ?? raw[3] ?? 0),
      startTime: Number(raw.startTime ?? raw[4] ?? 0),
      endTime: Number(raw.endTime ?? raw[5] ?? 0),
      computility: raw.computility ?? raw[6] ?? 0n,
      profitBasis: raw.profitBasis ?? raw[7] ?? 0n,
      collectionAmount: raw.collectionAmount ?? raw[8] ?? 0n,
      previousOrderId: Number(raw.previousOrderId ?? raw[9] ?? 0),
      nextOrderId: Number(raw.nextOrderId ?? raw[10] ?? 0),
      redeemedAt: Number(raw.redeemedAt ?? raw[11] ?? 0),
      settled: Boolean(raw.settled ?? raw[12] ?? false),
      status: Number(raw.status ?? raw[13] ?? 0),
    };
  } catch (e) {
    console.error('解析订单失败:', e);
    return null;
  }
}

// ================================================================
// 产品选择
// ================================================================
function selectProduct(product) {
  selectedProduct = product;
  document.querySelectorAll('.product-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.product) === product);
  });
  $('previewProduct').textContent = getProductText(product);
  updatePreview();
}

function updatePreview() {
  const val = parseFloat($('stakeInput').value) || 0;
  const rate = selectedProduct === 0 ? 0.225 : 0.6;
  const profit = val * rate;
  $('previewProfit').textContent = profit.toFixed(2) + ' UUSD';

  const days = selectedProduct === 0 ? 15 : 30;
  const end = new Date(Date.now() + days * 86400 * 1000);
  $('previewEndTime').textContent = end.toLocaleString('zh-CN', {
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit'
  });
}

$('stakeInput').addEventListener('input', updatePreview);

// ================================================================
// 连接钱包（连上即签名，签过才放行）
// ================================================================
async function connectWallet() {
  if (!window.ethereum) {
    showToast('错误', '请安装 MetaMask 或 TP 钱包', 'error');
    return;
  }
  try {
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    if (!accounts || accounts.length === 0) {
      showToast('错误', '未获取到账户', 'error');
      return;
    }

    const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
    const currentChainId = parseInt(chainIdHex, 16);
    if (currentChainId !== CONFIG.chainId) {
      const targetHex = '0x' + CONFIG.chainId.toString(16);
      try {
        await window.ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: targetHex }],
        });
        await new Promise(r => setTimeout(r, 1000));
      } catch (e) {
        if (e.code === 4902) {
          await window.ethereum.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: targetHex,
              chainName: CONFIG.chainName,
              rpcUrls: [CONFIG.rpcUrl],
              nativeCurrency: CONFIG.nativeCurrency,
              blockExplorerUrls: [CONFIG.explorerUrl]
            }],
          });
          await new Promise(r => setTimeout(r, 1000));
        } else {
          showToast('网络错误', '请切换到 ' + CONFIG.chainName, 'error');
          return;
        }
      }
    }

    provider = new ethers.BrowserProvider(window.ethereum);
    signer = await provider.getSigner();
    userAddress = await signer.getAddress();

    const code = await provider.getCode(CONFIG.stakingContract);
    if (code === '0x' || code === '0x0') {
      showToast('合约错误', '质押合约地址无代码', 'error');
      return;
    }

    stakingContract = new ethers.Contract(CONFIG.stakingContract, STAKING_ABI, signer);

    try {
      uusdAddress = await stakingContract.uusd();
      devAddress = await stakingContract.dev();
      uusdDecimals = Number(await stakingContract.uusdDecimals());
      uusdContract = new ethers.Contract(uusdAddress, UUSD_ABI, signer);
    } catch (e) {
      console.warn('读取代币地址失败:', e);
    }

    isConnected = true;
    $('walletBtnText').textContent = '已连接';
    $('walletBtn').classList.add('connected');
    $('walletAddress').textContent = shortenAddress(userAddress);
    $('networkBadge').textContent = CONFIG.chainName;
    $('stakeAddress').textContent = shortenAddress(userAddress);

    // ===== 连上即签：签名通过才放行 =====
    try {
      const cached = loadSigSession();
      if (cached && cached.address === userAddress.toLowerCase()) {
        walletSignature = cached;
        showToast('✅ 签名有效', '已恢复签名会话', 'success');
      } else {
        showToast('🔏 请签名', '请在钱包中签名以使用 DApp', 'info');
        await requestWalletSignature(userAddress);
        showToast('✅ 签名成功', '现在可以使用 DApp', 'success');
      }
    } catch (e) {
      showToast('签名失败', e.message, 'error');
      await disconnectWallet(true);
      return;
    }

    await loadAllData();

    window.ethereum.on('accountsChanged', async (newAccounts) => {
      if (newAccounts.length === 0) {
        disconnectWallet();
      } else {
        userAddress = newAccounts[0];
        $('walletAddress').textContent = shortenAddress(userAddress);
        $('stakeAddress').textContent = shortenAddress(userAddress);
        clearSigSession();
        try {
          showToast('🔏 请签名', '请为新钱包签名', 'info');
          await requestWalletSignature(userAddress);
          showToast('✅ 签名成功', '现在可以使用 DApp', 'success');
          await loadAllData();
        } catch (e) {
          showToast('签名失败', e.message, 'error');
          await disconnectWallet(true);
        }
      }
    });

    window.ethereum.on('chainChanged', () => window.location.reload());

  } catch (err) {
    console.error('连接失败:', err);
    lastError = err.message || '未知错误';
    showToast('连接失败', lastError, 'error');
  }
}

function disconnectWallet(silent = false) {
  isConnected = false;
  userAddress = null;
  stakingContract = null;
  signer = null;
  uusdContract = null;
  clearSigSession();
  $('walletBtnText').textContent = '连接钱包';
  $('walletBtn').classList.remove('connected');
  $('walletAddress').textContent = '';
  $('networkBadge').textContent = '未连接';
  if (!silent) showToast('已断开', '钱包已断开', 'info');
  resetUI();
}

function resetUI() {
  $('homeNextOrderId').textContent = '--';
  $('homeLiquidity').textContent = '--';
  $('homeMyComp').textContent = '--';
  $('stakeLiquidity').textContent = '--';
  $('stakeDevPrice').textContent = '--';
  $('statusDevPrice').textContent = '--';
  $('statusFunder').textContent = '--';
  $('profileComp').textContent = '0.00';
  $('profileTotalStaked').textContent = '0.00';
  $('pOrderCount').textContent = '0';
  $('pActiveStake').textContent = '0.00';
  $('pTotalProfit').textContent = '0.00';
  $('orderList').innerHTML = `<div class="empty-state"><i class="fas fa-file-invoice"></i>请连接钱包</div>`;
  $('stakeRecords').innerHTML = `<div class="empty-state"><i class="fas fa-inbox"></i>请连接钱包</div>`;
  $('stakeRecordCount').textContent = '0';
  $('orderCountBadge').textContent = '0 笔';
}

// ================================================================
// UUSD 授权
// ================================================================
async function checkAllowance() {
  if (!uusdContract || !userAddress) return 0n;
  try {
    const allowance = await uusdContract.allowance(userAddress, CONFIG.stakingContract);
    uusdAllowance = allowance;
    return allowance;
  } catch (e) {
    return 0n;
  }
}

async function approveUUSD(amount) {
  if (!uusdContract || !userAddress) {
    showToast('提示', '请先连接钱包', 'warning');
    return false;
  }
  try {
    const amountWei = ethers.parseUnits(amount.toString(), uusdDecimals);
    const tx = await uusdContract.approve(CONFIG.stakingContract, amountWei);
    showToast('⏳ 授权中', `授权 ${amount} UUSD ...`, 'info');
    await tx.wait();
    showToast('✅ 授权成功', `已授权 ${amount} UUSD`, 'success');
    await checkAllowance();
    return true;
  } catch (err) {
    showToast('授权失败', err.message || '交易被拒绝', 'error');
    return false;
  }
}

async function ensureAllowance(amount) {
  const allowance = await checkAllowance();
  const amountWei = ethers.parseUnits(amount.toString(), uusdDecimals);
  if (allowance >= amountWei) return true;

  return new Promise((resolve) => {
    if (confirm(`当前授权不足 (${ethers.formatUnits(allowance, uusdDecimals)} UUSD)，需授权 ${amount} UUSD。是否立即授权？`)) {
      approveUUSD(amount).then(resolve);
    } else {
      resolve(false);
    }
  });
}

// ================================================================
// 读取 LP 流动性和 DEV 价格
// ================================================================
async function fetchLiquidityAndPrice() {
  if (!provider) return { liquidity: null, price: null };
  try {
    if (!uusdAddress) uusdAddress = await stakingContract.uusd();
    if (!devAddress) devAddress = await stakingContract.dev();

    const pairContract = new ethers.Contract(CONFIG.pair, PAIR_ABI, provider);
    const reserves = await pairContract.getReserves();
    const token0 = await pairContract.token0();

    let uusdReserve, devReserve;
    if (token0.toLowerCase() === uusdAddress.toLowerCase()) {
      uusdReserve = reserves[0];
      devReserve = reserves[1];
    } else {
      uusdReserve = reserves[1];
      devReserve = reserves[0];
    }

    const price = Number(uusdReserve) / Number(devReserve);
    const liquidity = Number(ethers.formatUnits(uusdReserve, uusdDecimals));
    return { liquidity, price };
  } catch (err) {
    console.error('读取 LP 数据失败:', err);
    return { liquidity: null, price: null };
  }
}

// ================================================================
// 加载订单
// ================================================================
async function loadOrders() {
  if (!stakingContract || !userAddress) return;
  try {
    const ids = [];
    let i = 0;
    while (i < 500) {
      try {
        const id = await stakingContract.userOrderIds(userAddress, i);
        if (id === 0n || id === undefined) break;
        ids.push(Number(id));
        i++;
      } catch {
        break;
      }
    }

    const orders = [];
    for (const id of ids) {
      try {
        const raw = await stakingContract.getOrder(id);
        const o = parseOrder(raw);
        if (o) orders.push(o);
      } catch (e) {
        console.warn(`读取订单 ${id} 失败:`, e);
      }
    }

    allOrders = orders.sort((a, b) => b.id - a.id);
    $('stakeRecordCount').textContent = allOrders.length;
    $('orderCountBadge').textContent = allOrders.length + ' 笔';
    $('pOrderCount').textContent = allOrders.length;

    renderOrderList();
    renderStakeRecords();
  } catch (err) {
    console.error('加载订单失败:', err);
    allOrders = [];
    renderOrderList();
    renderStakeRecords();
  }
}

// ================================================================
// 加载所有数据
// ================================================================
async function loadAllData() {
  if (!stakingContract || !userAddress) return;
  try {
    const [nextId, minAmt, maxAmt, myComp] = await Promise.all([
      stakingContract.nextOrderId().catch(() => 1n),
      stakingContract.minStakeAmount().catch(() => 0n),
      stakingContract.maxStakeAmount().catch(() => 0n),
      stakingContract.computilityBalanceOf(userAddress).catch(() => 0n),
    ]);

    $('homeNextOrderId').textContent = (Number(nextId) - 1).toString();
    $('minStakeLabel').textContent = formatEther(minAmt, uusdDecimals);
    $('maxStakeLabel').textContent = formatEther(maxAmt, uusdDecimals);
    $('stakeRange').textContent = `${formatEther(minAmt, uusdDecimals)} - ${formatEther(maxAmt, uusdDecimals)}`;
    $('homeMyComp').textContent = formatEther(myComp, uusdDecimals);
    $('profileComp').textContent = formatEther(myComp, uusdDecimals);

    try {
      const renounced = await stakingContract.managementRenounced();
      if (renounced) {
        $('statusDot').className = 'dot-red';
        $('statusText').textContent = '管理权已放弃';
        $('statusFunder').textContent = '已锁死';
      } else {
        $('statusDot').className = 'dot-green';
        $('statusText').textContent = '运行中';
        const f = await stakingContract.funder();
        $('statusFunder').textContent = shortenAddress(f);
      }
    } catch (e) {
      $('statusFunder').textContent = '--';
    }

    const { liquidity, price } = await fetchLiquidityAndPrice();
    if (liquidity !== null && price !== null) {
      $('homeLiquidity').textContent = liquidity.toFixed(2);
      $('stakeLiquidity').textContent = liquidity.toFixed(2);
      const priceStr = '$' + price.toFixed(6);
      $('stakeDevPrice').textContent = priceStr;
      $('statusDevPrice').textContent = priceStr;
    } else {
      $('homeLiquidity').textContent = '--';
      $('stakeLiquidity').textContent = '--';
      $('stakeDevPrice').textContent = '--';
      $('statusDevPrice').textContent = '--';
    }

    await loadOrders();
    updateProfileData();
  } catch (err) {
    console.error('加载数据失败:', err);
    lastError = err.message || '加载失败';
  }
}

// ================================================================
// 渲染订单
// ================================================================
function renderOrderList() {
  let filtered = [...allOrders];
  if (currentFilter !== 'all') {
    const statusMap = { staking: 1, redeemed: 2, reinvested: 3 };
    const target = statusMap[currentFilter];
    if (target !== undefined) filtered = filtered.filter(o => o.status === target);
  }

  if (filtered.length === 0) {
    $('orderList').innerHTML = `<div class="empty-state"><i class="fas fa-file-invoice"></i>暂无订单</div>`;
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  let html = '';
  for (const o of filtered) {
    const status = o.status;
    const isMatured = o.endTime > 0 && o.endTime < now;
    const canRedeem = status === OrderStatus.Staking && isMatured;
    const canReinvest = status === OrderStatus.Redeemed && o.nextOrderId === 0;

    const principalDisplay = formatEther(o.principal, uusdDecimals);
    const profitDisplay = formatEther(o.profitBasis, uusdDecimals);
    const startDisplay = formatTime(o.startTime);
    const endDisplay = formatTime(o.endTime);

    let statusDisplay = getStatusText(status);
    if (status === OrderStatus.Staking && isMatured) statusDisplay = '🔴 已到期';

    html += `
      <div class="order-item status-${getStatusClass(status)}">
        <div class="order-header">
          <span>
            <span class="order-id">#${o.id}</span>
            <span class="order-product">${getProductText(o.product)}</span>
          </span>
          <span class="status-badge ${getStatusClass(status)}">${statusDisplay}</span>
        </div>
        <div class="detail-grid">
          <span>本金: <strong>${principalDisplay} UUSD</strong></span>
          <span>预期收益: <strong>${profitDisplay} UUSD</strong></span>
          <span>开始: <strong>${startDisplay}</strong></span>
          <span>到期: <strong>${endDisplay}</strong></span>
          ${o.previousOrderId > 0 ? `<span style="grid-column:span 2;">来源订单: <strong>#${o.previousOrderId}</strong></span>` : ''}
          ${o.nextOrderId > 0 ? `<span style="grid-column:span 2;">复投至: <strong>#${o.nextOrderId}</strong></span>` : ''}
        </div>
        <div class="order-actions">
          ${canRedeem ? `<button class="btn-sm green" onclick="doRedeem(${o.id})">🔄 赎回</button>` : ''}
          ${canReinvest ? `<button class="btn-sm gold" onclick="doReinvest(${o.id}, ${o.product})">🔁 复投</button>` : ''}
          <button class="btn-sm blue" onclick="viewOrder(${o.id})">📄 详情</button>
        </div>
      </div>
    `;
  }
  $('orderList').innerHTML = html;
}

function renderStakeRecords() {
  let filtered = [...allOrders];
  if (currentFilter !== 'all') {
    const statusMap = { staking: 1, redeemed: 2, reinvested: 3 };
    const target = statusMap[currentFilter];
    if (target !== undefined) filtered = filtered.filter(o => o.status === target);
  }

  if (filtered.length === 0) {
    $('stakeRecords').innerHTML = `<div class="empty-state"><i class="fas fa-inbox"></i>暂无记录</div>`;
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  let html = '';
  for (const o of filtered) {
    const status = o.status;
    const isMatured = o.endTime > 0 && o.endTime < now;
    const canRedeem = status === OrderStatus.Staking && isMatured;
    const canReinvest = status === OrderStatus.Redeemed && o.nextOrderId === 0;

    const principalDisplay = formatEther(o.principal, uusdDecimals);
    const profitDisplay = formatEther(o.profitBasis, uusdDecimals);
    const startDisplay = formatTime(o.startTime);
    const endDisplay = formatTime(o.endTime);

    let statusDisplay = getStatusText(status);
    if (status === OrderStatus.Staking && isMatured) statusDisplay = '🔴 已到期';

    html += `
      <div class="order-item status-${getStatusClass(status)}">
        <div class="order-header">
          <span>
            <span class="order-id">#${o.id}</span>
            <span class="order-product">${getProductText(o.product)}</span>
          </span>
          <span class="status-badge ${getStatusClass(status)}">${statusDisplay}</span>
        </div>
        <div class="detail-grid">
          <span>本金: <strong>${principalDisplay} UUSD</strong></span>
          <span>预期收益: <strong>${profitDisplay} UUSD</strong></span>
          <span>开始: <strong>${startDisplay}</strong></span>
          <span>到期: <strong>${endDisplay}</strong></span>
        </div>
        <div class="order-actions">
          ${canRedeem ? `<button class="btn-sm green" onclick="doRedeem(${o.id})">🔄 赎回</button>` : ''}
          ${canReinvest ? `<button class="btn-sm gold" onclick="doReinvest(${o.id}, ${o.product})">🔁 复投</button>` : ''}
          <button class="btn-sm blue" onclick="viewOrder(${o.id})">📄 详情</button>
        </div>
      </div>
    `;
  }
  $('stakeRecords').innerHTML = html;
}

// ================================================================
// 个人统计
// ================================================================
function updateProfileData() {
  let totalPrincipal = 0;
  let activePrincipal = 0;
  let totalProfit = 0;

  for (const o of allOrders) {
    const principal = parseFloat(formatEther(o.principal, uusdDecimals));
    const profit = parseFloat(formatEther(o.profitBasis, uusdDecimals));
    totalPrincipal += principal;
    if (o.status === OrderStatus.Staking) activePrincipal += principal;
    if (o.status === OrderStatus.Redeemed || o.status === OrderStatus.Reinvested) {
      totalProfit += profit;
    }
  }

  $('profileTotalStaked').textContent = totalPrincipal.toFixed(2);
  $('pActiveStake').textContent = activePrincipal.toFixed(2);
  $('pTotalProfit').textContent = totalProfit.toFixed(2);
}

// ================================================================
// 查看订单
// ================================================================
window.viewOrder = async function(orderId) {
  if (!stakingContract) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try {
    const raw = await stakingContract.getOrder(orderId);
    const o = parseOrder(raw);
    if (!o) { showToast('错误', '订单解析失败', 'error'); return; }
    showToast('📄 订单详情',
      `#${orderId} | ${getProductText(o.product)} | 本金: ${formatEther(o.principal, uusdDecimals)} UUSD | 预期收益: ${formatEther(o.profitBasis, uusdDecimals)} UUSD | 状态: ${getStatusText(o.status)}`,
      'info');
  } catch (e) {
    showToast('错误', '订单不存在或加载失败', 'error');
  }
};

// ================================================================
// 赎回（带签名守卫）
// ================================================================
window.doRedeem = async function(orderId) {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }

  try { await requireSignature(); }
  catch (e) { showToast('需要签名', e.message, 'error'); return; }

  try {
    const deadline = Math.floor(Date.now() / 1000) + 600;
    const maxDevIn = ethers.MaxUint256;
    showToast('⏳ 赎回中', `订单 #${orderId} 已提交`, 'info');
    const tx = await stakingContract.redeem(orderId, maxDevIn, deadline);
    await tx.wait();
    showToast('✅ 赎回成功', `订单 #${orderId} 已赎回`, 'success');
    await loadAllData();
    navigateTo('orders');
  } catch (err) {
    console.error('赎回失败:', err);
    let msg = err.message || '交易失败';
    if (msg.includes('not matured')) msg = '订单尚未到期';
    else if (msg.includes('status')) msg = '订单状态不允许赎回';
    showToast('赎回失败', msg, 'error');
  }
};

// ================================================================
// 复投（带签名守卫）
// ================================================================
window.doReinvest = async function(orderId, product) {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }

  try { await requireSignature(); }
  catch (e) { showToast('需要签名', e.message, 'error'); return; }

  try {
    const raw = await stakingContract.getOrder(orderId);
    const o = parseOrder(raw);
    if (!o) { showToast('错误', '订单不存在', 'error'); return; }
    if (o.status !== OrderStatus.Redeemed) {
      showToast('错误', `订单状态为 "${getStatusText(o.status)}"，无法复投`, 'error');
      return;
    }
    if (o.nextOrderId !== 0) {
      showToast('错误', '该订单已复投过', 'error');
      return;
    }

    const principalNum = parseFloat(formatEther(o.principal, uusdDecimals));
    const authorized = await ensureAllowance(principalNum);
    if (!authorized) return;

    const deadline = Math.floor(Date.now() / 1000) + 600;
    showToast('⏳ 复投中', `订单 #${orderId} 已提交`, 'info');
    const tx = await stakingContract.reinvest(orderId, product, 0n, 0n, deadline);
    await tx.wait();
    showToast('✅ 复投成功', `订单 #${orderId} 已复投`, 'success');
    await loadAllData();
  } catch (err) {
    console.error('复投失败:', err);
    let msg = err.message || '交易失败';
    if (msg.includes('insufficient')) msg = 'UUSD 余额不足';
    else if (msg.includes('allowance')) msg = '请先授权 UUSD';
    else if (msg.includes('status')) msg = '订单状态不允许复投';
    else if (msg.includes('reinvested')) msg = '该订单已复投';
    showToast('复投失败', msg, 'error');
  }
};

// ================================================================
// 批量赎回（带签名守卫）
// ================================================================
window.batchRedeem = async function() {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }

  try { await requireSignature(); }
  catch (e) { showToast('需要签名', e.message, 'error'); return; }

  const now = Math.floor(Date.now() / 1000);
  const matured = allOrders.filter(o =>
    o.status === OrderStatus.Staking && o.endTime > 0 && o.endTime < now
  );
  if (matured.length === 0) { showToast('提示', '没有可赎回的订单', 'info'); return; }
  showToast('⏳ 批量赎回', `正在赎回 ${matured.length} 个订单...`, 'info');
  let success = 0;
  for (const o of matured) {
    try {
      const deadline = Math.floor(Date.now() / 1000) + 600;
      const tx = await stakingContract.redeem(o.id, ethers.MaxUint256, deadline);
      await tx.wait();
      success++;
    } catch (e) {
      console.error(`订单 #${o.id} 赎回失败:`, e);
    }
  }
  showToast('✅ 批量赎回完成', `成功 ${success}/${matured.length}`, 'success');
  await loadAllData();
};

window.refreshOrders = function() {
  loadOrders();
  showToast('已刷新', '订单数据已更新', 'success');
};

window.refreshAll = function() {
  loadAllData();
  showToast('已刷新', '数据已更新', 'success');
};

// ================================================================
// 复投链追踪
// ================================================================
window.showReinvestmentChain = async function() {
  const input = $('chainOrderInput');
  const orderId = parseInt(input.value);
  if (!orderId || orderId <= 0) { showToast('输入错误', '请输入有效订单ID', 'error'); return; }
  if (!stakingContract) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try {
    const chain = [];
    let currentId = orderId;
    let maxLoop = 20;
    while (currentId > 0 && maxLoop > 0) {
      maxLoop--;
      const raw = await stakingContract.getOrder(currentId);
      const o = parseOrder(raw);
      if (!o || o.id === 0) break;
      chain.push({
        id: currentId,
        status: o.status,
        product: o.product,
        principal: formatEther(o.principal, uusdDecimals),
        nextOrderId: o.nextOrderId
      });
      if (o.nextOrderId === 0 || o.nextOrderId === currentId) break;
      currentId = o.nextOrderId;
    }

    const container = $('reinvestmentChain');
    if (chain.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:20px 0;"><i class="fas fa-link" style="font-size:28px;"></i>未找到订单</div>`;
      return;
    }
    let html = `<div style="font-size:13px;color:var(--text-secondary);margin-bottom:8px;">复投链 (共 ${chain.length} 个订单)</div>`;
    for (let i = 0; i < chain.length; i++) {
      const c = chain[i];
      const arrow = i < chain.length - 1 ? ' ➜ ' : '';
      html += `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:var(--bg-primary);border-radius:6px;margin-bottom:4px;font-size:13px;">
          <span>
            <strong style="color:var(--blue);">#${c.id}</strong>
            <span style="color:var(--gold);margin-left:6px;">${getProductText(c.product)}</span>
            <span style="color:var(--text-secondary);margin-left:6px;">${getStatusText(c.status)}</span>
            <span style="color:var(--text-muted);margin-left:6px;">${c.principal} UUSD</span>
          </span>
          <span style="color:var(--text-secondary);">${c.nextOrderId > 0 ? '✅ 已复投' : '❌ 未复投'}${arrow}</span>
        </div>
      `;
    }
    container.innerHTML = html;
  } catch (e) {
    showToast('错误', '查询失败: ' + e.message, 'error');
  }
};

// ================================================================
// 质押提交（带签名守卫）
// ================================================================
$('stakeSubmitBtn').addEventListener('click', async () => {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }

  try { await requireSignature(); }
  catch (e) { showToast('需要签名', e.message, 'error'); return; }

  const amount = $('stakeInput').value.trim();
  if (!amount || parseFloat(amount) <= 0) { showToast('输入错误', '请输入有效质押数量', 'error'); return; }

  const min = parseFloat($('minStakeLabel').textContent) || 10;
  const max = parseFloat($('maxStakeLabel').textContent) || 1000;
  const val = parseFloat(amount);
  if (val < min || val > max) {
    showToast('输入错误', `质押数量需在 ${min} - ${max} UUSD 之间`, 'error');
    return;
  }

  const authorized = await ensureAllowance(val);
  if (!authorized) return;

  try {
    const amtWei = ethers.parseUnits(amount, uusdDecimals);
    const deadline = Math.floor(Date.now() / 1000) + 600;
    $('stakeSubmitBtn').disabled = true;
    $('stakeSubmitBtn').innerHTML = '<span class="spinner"></span> 处理中...';

    const tx = await stakingContract.deposit(amtWei, selectedProduct, 0n, 0n, deadline);
    showToast('⏳ 质押中', `${amount} UUSD 已提交`, 'info');
    await tx.wait();
    showToast('✅ 质押成功', `${amount} UUSD 已质押`, 'success');
    $('stakeInput').value = '';
    updatePreview();
    await loadAllData();
  } catch (err) {
    console.error('质押失败:', err);
    let msg = err.message || '交易失败';
    if (msg.includes('amount')) msg = '金额超出范围';
    else if (msg.includes('product')) msg = '产品类型错误';
    showToast('质押失败', msg, 'error');
  } finally {
    $('stakeSubmitBtn').disabled = false;
    $('stakeSubmitBtn').innerHTML = '<i class="fas fa-lock"></i> 质押';
  }
});

// ================================================================
// 页面导航
// ================================================================
function navigateTo(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const target = document.getElementById('page-' + page);
  if (target) target.classList.add('active');
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.page === page);
  });
  if (isConnected && stakingContract) loadAllData();
}

document.querySelectorAll('.nav-item').forEach(item => {
  item.addEventListener('click', () => navigateTo(item.dataset.page));
});

document.querySelectorAll('#stakeTabs .tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('#stakeTabs .tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    currentFilter = tab.dataset.filter;
    renderStakeRecords();
  });
});

// ================================================================
// 钱包按钮
// ================================================================
$('walletBtn').addEventListener('click', () => {
  if (isConnected) disconnectWallet();
  else connectWallet();
});

// ================================================================
// 初始化
// ================================================================
updatePreview();
if (window.ethereum && window.ethereum.selectedAddress) {
  setTimeout(connectWallet, 500);
}

console.log('🚀 DevDao DApp 已加载');
console.log('📋 质押合约:', CONFIG.stakingContract);
console.log('📋 DEV 代币:', CONFIG.devToken);
console.log('📋 Pair:', CONFIG.pair);

window.navigateTo = navigateTo;
window.connectWallet = connectWallet;
window.selectProduct = selectProduct;
