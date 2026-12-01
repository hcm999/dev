// ============ DAPP 应用脚本（独立，不依赖 common） ============

// ================================================================
// 配置 — ANG 合约（基于提供的 ABI）
// ================================================================
const CONFIG = {
  stakingContract: '0x220cc4a150df778599f39c3de3825ffb3170908b', // 请替换为 ANG 合约地址
  usdtToken: '0x55d398326f99059fF775485246999027B3197955',      // BSC USDT
  angToken: '0x87ca5fb0656a51a183e238d66fdec33ad64c2095',        // 请替换为 ANG 代币地址
  pair: '0xc247affb4634629f9478d737f256c1f7c0468164',
  chainId: 56,
  chainName: 'BSC',
  rpcUrl: 'https://bsc-dataseed.binance.org/',
  explorerUrl: 'https://bscscan.com/',
  nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
};

// ================================================================
// 钱包签名鉴权
// ================================================================
const AUTH = {
  sessionKey: 'ang_staking_wallet_sig',
  validMs: 12 * 3600 * 1000,
  messagePrefix: 'ANG Staking DApp 登录'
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
  const nonce = 'ang-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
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
  const sig = { address: address.toLowerCase(), signature, message, signedAt: Date.now() };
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

// ================================================================
// 合约 ABI — 基于提供的 ANG ABI 整理
// ================================================================
const ERC20_ABI = [
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function decimals() external view returns (uint8)",
  "function balanceOf(address) external view returns (uint256)"
];

const STAKING_ABI = [
  // 常量
  "function MIN_STAKE_AMOUNT() view returns (uint256)",
  "function MAX_STAKE_AMOUNT() view returns (uint256)",
  "function PERIOD_15() view returns (uint8)",
  "function PERIOD_30() view returns (uint8)",
  "function DAILY_RATE_15_BPS() view returns (uint256)",
  "function DAILY_RATE_30_BPS() view returns (uint256)",
  // 代币地址
  "function USDT() view returns (address)",
  "function ANG() view returns (address)",
  // 全局状态
  "function nextOrderId() view returns (uint256)",
  "function totalActivePrincipal() view returns (uint256)",
  "function activePrincipalOf(address) view returns (uint256)",
  "function stakeCount(address) view returns (uint256)",
  "function hasActiveOrder(address) view returns (bool)",
  // 订单读取
  "function userStakeRecord(address, uint256) view returns (uint64 orderId, uint40 stakeTime, uint40 unstakeTime, uint160 amount, uint8 periodDays, bool unstaked, bool restaked, bool profitClaimed, bool profitExpired, bool protectionEligible)",
  "function orderInfo(address, uint256) view returns (tuple(uint64 orderId, uint40 stakeTime, uint40 unstakeTime, uint160 amount, uint8 periodDays, bool unstaked, bool restaked, bool profitClaimed, bool profitExpired, bool protectionEligible) record, uint256 maturityTime, uint256 totalProfitUSDT, bool canUnstake, bool canRestake, bool restakeExpired, uint256 currentProtectionGrossPayout, uint256 currentUserPrincipalPayout, uint256 currentBackstopPayout)",
  "function staticProfitOf(address, uint256) view returns (uint256)",
  "function totalProfitOf(address, uint256) view returns (uint256)",
  // 保护状态
  "function protectionActive() view returns (bool)",
  "function protectionRound() view returns (uint256)",
  "function protectionInfo() view returns (bool active, uint256 round, uint256 highReserve, uint256 currentReserve, uint256 triggerReserve, uint256 eligiblePrincipal, uint256 ratioE18, uint256 userPayoutBps, uint256 backstopPayoutBps, uint256 firstCutoffOrderId)",
  "function historicalHighReserve() view returns (uint256)",
  "function protectionUnpaidUSDT() view returns (uint256)",
  "function protectionPaidUSDT() view returns (uint256)",
  "function manualBackstopMode() view returns (bool)",
  // 核心操作
  "function stake(uint160 amount, uint8 periodDays, uint256 amountOutMin)",
  "function unstake(uint256 index) returns (uint256 userPaidPrincipal)",
  "function restake(uint256 oldIndex, uint160 newAmount, uint8 newPeriodDays, uint256 amountOutMin)",
  // 事件
  "event Staked(address indexed user, uint256 indexed orderId, uint256 indexed index, uint256 amount, uint8 periodDays, uint256 maturityTime)",
  "event PrincipalRedeemed(address indexed user, uint256 indexed orderId, uint256 indexed index, uint256 principal, uint256 protectionGrossPayout, uint256 userPrincipalPaid, uint256 backstopPaid, bool protectionRedeem, uint256 protectionRound, uint256 protectionRatioE18, uint256 usedAng)",
  "event ProfitClaimed(address indexed user, uint256 indexed orderId, uint256 indexed index, uint256 totalProfitUSDT, uint256 staticProfitUSDTValue, uint256 userUSDT, uint256 userANG, uint256 systemUSDT, uint256 usedAngForUSDT)",
];

// ================================================================
// 全局状态
// ================================================================
let provider, signer, stakingContract;
let userAddress = null;
let allOrders = [];           // 统一存放所有订单（含索引）
let currentFilter = 'all';
let isConnected = false;
let lastError = '无';
let usdtAddress = null;
let angAddress = null;
let usdtContract = null;
let usdtAllowance = 0n;
let selectedProduct = 15;     // 15 或 30
let usdtDecimals = 18;

const OrderStatus = { Staking: 1, Redeemed: 2, Reinvested: 3 };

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
function formatUnits(val, decimals = 18, digits = 2) {
  if (val === undefined || val === null) return '0';
  return parseFloat(ethers.formatUnits(val, decimals)).toFixed(digits);
}

function formatTime(ts) {
  if (!ts || ts === 0) return '--';
  const d = new Date(Number(ts) * 1000);
  return d.toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });
}

function getProductText(periodDays) {
  return periodDays === 15 ? '15天' : periodDays === 30 ? '30天' : periodDays + '天';
}

function shortenAddress(addr) {
  if (!addr) return '';
  return addr.slice(0, 2) + '...' + addr.slice(-6);
}

function getStatusText(order) {
  if (order.restaked) return '已复投';
  if (order.unstaked) return '已赎回';
  if (order.canUnstake) return '🔴 已到期';
  return '质押中';
}

function getStatusClass(order) {
  if (order.restaked) return 'reinvested';
  if (order.unstaked) return 'redeemed';
  return 'staking';
}

// ================================================================
// 产品选择
// ================================================================
function selectProduct(periodDays) {
  selectedProduct = periodDays;
  document.querySelectorAll('.product-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.product) === periodDays);
  });
  $('previewProduct').textContent = getProductText(periodDays);
  updatePreview();
}

async function updatePreview() {
  const val = parseFloat($('stakeInput').value) || 0;

  // 从合约读取日利率（BPS，1/10000）
  let dailyRateBps;
  try {
    if (selectedProduct === 15) {
      dailyRateBps = Number(await stakingContract.DAILY_RATE_15_BPS());
    } else {
      dailyRateBps = Number(await stakingContract.DAILY_RATE_30_BPS());
    }
  } catch (e) {
    // 未连接钱包时的回退值，按合约实际值修改
    dailyRateBps = selectedProduct === 15 ? 150 : 200;
  }

  // 总收益率 = 日利率 * 天数 / 10000
  const rate = (dailyRateBps * selectedProduct) / 10000;
  const profit = val * rate;
  $('previewProfit').textContent = profit.toFixed(2) + ' USDT';

  const days = selectedProduct;
  const end = new Date(Date.now() + days * 86400 * 1000);
  $('previewEndTime').textContent = end.toLocaleString('zh-CN', {
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit'
  });
}

$('stakeInput').addEventListener('input', updatePreview);
  
// ================================================================
// 连接钱包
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
      usdtAddress = await stakingContract.USDT();
      angAddress = await stakingContract.ANG();
      const tempUsdt = new ethers.Contract(usdtAddress, ERC20_ABI, signer);
      usdtDecimals = Number(await tempUsdt.decimals());
      usdtContract = new ethers.Contract(usdtAddress, ERC20_ABI, signer);
    } catch (e) {
      console.warn('读取代币地址失败:', e);
    }

    isConnected = true;
    $('walletBtnText').textContent = '已连接';
    $('walletBtn').classList.add('connected');
    $('walletAddress').textContent = shortenAddress(userAddress);
    $('networkBadge').textContent = CONFIG.chainName;
    $('stakeAddress').textContent = shortenAddress(userAddress);

    // 签名鉴权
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
  usdtContract = null;
  clearSigSession();
  $('walletBtnText').textContent = '连接钱包';
  $('walletBtn').classList.remove('connected');
  $('walletAddress').textContent = '';
  $('networkBadge').textContent = '未连接';
  if (!silent) showToast('已断开', '钱包已断开', 'info');
  resetUI();
}

function resetUI() {
  $('statusDot').className = 'dot-green';
  $('statusText').textContent = '未连接';

  $('homeNextOrderId').textContent = '--';
  $('homeTotalActive').textContent = '--';
  $('homeMyComp').textContent = '--';
  $('stakeTotalActive').textContent = '--';
  $('stakeProtection').textContent = '--';
  $('statusProtection').textContent = '--';
  $('statusLp').textContent = '--';
  $('profileComp').textContent = '0.00';
  $('profileTotalStaked').textContent = '0.00';
  $('pOrderCount').textContent = '0';
  $('pActiveStake').textContent = '0.00';
  $('pTotalProfit').textContent = '0.00';
  $('orderList').innerHTML = `<div class="empty-state"><i class="fas fa-file-invoice"></i>请连接钱包</div>`;
  $('stakeRecords').innerHTML = `<div class="empty-state"><i class="fas fa-inbox"></i>请连接钱包</div>`;
  $('stakeRecordCount').textContent = '0';
  $('orderCountBadge').textContent = '0 笔';

  // 清空熔断诊断字段
  ['ppActive','ppRound','ppHigh','ppCurrent','ppTrigger','ppRatio','ppUnpaid','ppPaid','ppManual']
    .forEach(id => {
      const el = $(id);
      if (el) { el.textContent = '--'; el.className = 'diag-value'; }
    });
}

// ================================================================
// USDT 授权
// ================================================================
async function checkAllowance() {
  if (!usdtContract || !userAddress) return 0n;
  try {
    const allowance = await usdtContract.allowance(userAddress, CONFIG.stakingContract);
    usdtAllowance = allowance;
    return allowance;
  } catch (e) {
    return 0n;
  }
}

async function approveUSDT(amount) {
  if (!usdtContract || !userAddress) {
    showToast('提示', '请先连接钱包', 'warning');
    return false;
  }
  try {
    const amountWei = ethers.parseUnits(amount.toString(), usdtDecimals);
    const tx = await usdtContract.approve(CONFIG.stakingContract, amountWei);
    showToast('⏳ 授权中', `授权 ${amount} USDT ...`, 'info');
    await tx.wait();
    showToast('✅ 授权成功', `已授权 ${amount} USDT`, 'success');
    await checkAllowance();
    return true;
  } catch (err) {
    showToast('授权失败', err.message || '交易被拒绝', 'error');
    return false;
  }
}

async function ensureAllowance(amount) {
  const allowance = await checkAllowance();
  const amountWei = ethers.parseUnits(amount.toString(), usdtDecimals);
  if (allowance >= amountWei) return true;
  return new Promise((resolve) => {
    if (confirm(`当前授权不足 (${ethers.formatUnits(allowance, usdtDecimals)} USDT)，需授权 ${amount} USDT。是否立即授权？`)) {
      approveUSDT(amount).then(resolve);
    } else {
      resolve(false);
    }
  });
}

// ================================================================
// 读取保护状态 & 全局统计
// ================================================================
async function fetchProtectionState() {
  if (!stakingContract) return null;
  try {
    const [active, round, highReserve, currentReserve, triggerReserve, eligiblePrincipal, ratioE18, userPayoutBps, backstopPayoutBps] = await stakingContract.protectionInfo();
    return { active, round: Number(round), highReserve, currentReserve, triggerReserve, eligiblePrincipal, ratioE18, userPayoutBps, backstopPayoutBps };
  } catch (e) {
    console.warn('读取保护状态失败:', e);
    return null;
  }
}

async function renderProtectionDiagnosis() {
  if (!stakingContract) return;
  try {
    const info = await stakingContract.protectionInfo();
    const active = info.active ?? info[0];
    const round = info.round ?? info[1];
    const highReserve = info.highReserve ?? info[2];
    const currentReserve = info.currentReserve ?? info[3];
    const triggerReserve = info.triggerReserve ?? info[4];
    const ratioE18 = info.ratioE18 ?? info[6];

    const [unpaid, paid, manual] = await Promise.all([
      stakingContract.protectionUnpaidUSDT().catch(() => 0n),
      stakingContract.protectionPaidUSDT().catch(() => 0n),
      stakingContract.manualBackstopMode().catch(() => false),
    ]);

    const highNum = parseFloat(ethers.formatUnits(highReserve, 18));
    const currentNum = parseFloat(ethers.formatUnits(currentReserve, 18));
    const triggerNum = parseFloat(ethers.formatUnits(triggerReserve, 18));
    const ratioNum = parseFloat(ethers.formatUnits(ratioE18, 18)); // 1 = 100%
    const unpaidNum = parseFloat(ethers.formatUnits(unpaid, 18));
    const paidNum = parseFloat(ethers.formatUnits(paid, 18));

    const set = (id, text, cls = '') => {
      const el = $(id);
      if (!el) return;
      el.textContent = text;
      el.className = 'diag-value ' + cls;
    };

    set('ppActive', active ? '⚠️ 是' : '✅ 否', active ? 'err' : 'ok');
    set('ppRound', String(round));
    set('ppHigh', highNum.toFixed(2) + ' USDT');
    set('ppCurrent', currentNum.toFixed(2) + ' USDT',
      currentNum <= triggerNum ? 'err' : 'ok');
    set('ppTrigger', triggerNum.toFixed(2) + ' USDT');
    set('ppRatio', (ratioNum * 100).toFixed(2) + '%',
      ratioNum < 1 ? 'warn' : 'ok');
    set('ppUnpaid', unpaidNum.toFixed(2) + ' USDT');
    set('ppPaid', paidNum.toFixed(2) + ' USDT');
    set('ppManual', manual ? '⚠️ 已激活' : '✅ 否', manual ? 'err' : 'ok');
  } catch (e) {
    console.warn('读取熔断诊断失败:', e);
  }
}

// ================================================================
// 加载订单
// ================================================================
async function loadOrders() {
  if (!stakingContract || !userAddress) return;
  try {
    const count = Number(await stakingContract.stakeCount(userAddress));
    const orders = [];
    for (let i = 0; i < count; i++) {
      try {
        const orderInfo = await stakingContract.orderInfo(userAddress, i);
        const record = orderInfo.record;
        const o = {
          index: i,
          orderId: Number(record.orderId),
          stakeTime: Number(record.stakeTime),
          unstakeTime: Number(record.unstakeTime),
          amount: record.amount,
          periodDays: Number(record.periodDays),
          unstaked: record.unstaked,
          restaked: record.restaked,
          profitClaimed: record.profitClaimed,
          profitExpired: record.profitExpired,
          protectionEligible: record.protectionEligible,
          maturityTime: Number(orderInfo.maturityTime),
          totalProfitUSDT: orderInfo.totalProfitUSDT,
          canUnstake: orderInfo.canUnstake,
          canRestake: orderInfo.canRestake,
          restakeExpired: orderInfo.restakeExpired,
          protectionGrossPayout: orderInfo.currentProtectionGrossPayout,
          userPrincipalPayout: orderInfo.currentUserPrincipalPayout,
          backstopPayout: orderInfo.currentBackstopPayout,
        };
        orders.push(o);
      } catch (e) {
        console.warn(`读取订单索引 ${i} 失败:`, e);
      }
    }
    allOrders = orders.sort((a, b) => b.orderId - a.orderId);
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
    const [nextId, totalActive, myActive, minAmt, maxAmt] = await Promise.all([
      stakingContract.nextOrderId().catch(() => 1n),
      stakingContract.totalActivePrincipal().catch(() => 0n),
      stakingContract.activePrincipalOf(userAddress).catch(() => 0n),
      stakingContract.MIN_STAKE_AMOUNT().catch(() => 0n),
      stakingContract.MAX_STAKE_AMOUNT().catch(() => 0n),
    ]);

    $('homeNextOrderId').textContent = (Number(nextId) - 1).toString();
    $('homeTotalActive').textContent = formatUnits(totalActive, usdtDecimals, 2);
    $('homeMyComp').textContent = formatUnits(myActive, usdtDecimals, 2);
    $('stakeTotalActive').textContent = formatUnits(totalActive, usdtDecimals, 2);
    $('minStakeLabel').textContent = formatUnits(minAmt, usdtDecimals, 0);
    $('maxStakeLabel').textContent = formatUnits(maxAmt, usdtDecimals, 0);
    $('stakeRange').textContent = `${formatUnits(minAmt, usdtDecimals, 0)} - ${formatUnits(maxAmt, usdtDecimals, 0)}`;
    $('profileComp').textContent = formatUnits(myActive, usdtDecimals, 2);

    // 保护状态
    const prot = await fetchProtectionState();
    if (prot) {
      if (prot.active) {
        $('statusDot').className = 'dot-red';
        $('statusText').textContent = '保护中';
        $('statusProtection').textContent = `第${prot.round}轮`;
        $('stakeProtection').textContent = '⚠️ 保护中';
      } else {
        $('statusDot').className = 'dot-green';
        $('statusText').textContent = '正常运行';
        $('statusProtection').textContent = '未触发';
        $('stakeProtection').textContent = '✅ 安全';
      }
      if (prot.currentReserve != null) {
        $('statusLp').textContent = formatUnits(prot.currentReserve, 18, 0) + ' USDT';
      }
    } else {
      $('statusProtection').textContent = '--';
      $('statusLp').textContent = '--';
    }

    await renderProtectionDiagnosis();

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
    if (currentFilter === 'staking') filtered = filtered.filter(o => !o.unstaked && !o.restaked);
    else if (currentFilter === 'redeemed') filtered = filtered.filter(o => o.unstaked && !o.restaked);
    else if (currentFilter === 'reinvested') filtered = filtered.filter(o => o.restaked);
  }

  if (filtered.length === 0) {
    $('orderList').innerHTML = `<div class="empty-state"><i class="fas fa-file-invoice"></i>暂无订单</div>`;
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  let html = '';
  for (const o of filtered) {
    const isMatured = o.maturityTime > 0 && o.maturityTime < now;
    const canRedeem = o.canUnstake;
    const canReinvest = o.canRestake;
    const principalDisplay = formatUnits(o.amount, usdtDecimals, 2);
    const profitDisplay = formatUnits(o.totalProfitUSDT, usdtDecimals, 2);
    const startDisplay = formatTime(o.stakeTime);
    const endDisplay = formatTime(o.maturityTime);
    const statusText = getStatusText(o);
    const statusClass = getStatusClass(o);

    html += `
      <div class="order-item status-${statusClass}">
        <div class="order-header">
          <span>
            <span class="order-id">#${o.orderId}</span>
            <span class="order-product">${getProductText(o.periodDays)}</span>
          </span>
          <span class="status-badge ${statusClass}">${statusText}</span>
        </div>
        <div class="detail-grid">
          <span>本金: <strong>${principalDisplay} USDT</strong></span>
          <span>预期收益: <strong>${profitDisplay} USDT</strong></span>
          <span>开始: <strong>${startDisplay}</strong></span>
          <span>到期: <strong>${endDisplay}</strong></span>
          ${o.protectionEligible ? `<span style="grid-column:span 2;color:var(--gold);">🛡️ 已加入本金保护</span>` : ''}
        </div>
        <div class="order-actions">
          ${canRedeem ? `<button class="btn-sm green" onclick="doRedeem(${o.index})">🔄 赎回</button>` : ''}
          ${canReinvest ? `<button class="btn-sm gold" onclick="doReinvest(${o.index}, ${o.periodDays})">🔁 复投</button>` : ''}
          <button class="btn-sm blue" onclick="viewOrder(${o.orderId})">📄 详情</button>
        </div>
      </div>
    `;
  }
  $('orderList').innerHTML = html;
}

function renderStakeRecords() {
  let filtered = [...allOrders];
  if (currentFilter !== 'all') {
    if (currentFilter === 'staking') filtered = filtered.filter(o => !o.unstaked && !o.restaked);
    else if (currentFilter === 'redeemed') filtered = filtered.filter(o => o.unstaked && !o.restaked);
    else if (currentFilter === 'reinvested') filtered = filtered.filter(o => o.restaked);
  }

  if (filtered.length === 0) {
    $('stakeRecords').innerHTML = `<div class="empty-state"><i class="fas fa-inbox"></i>暂无记录</div>`;
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  let html = '';
  for (const o of filtered) {
    const canRedeem = o.canUnstake;
    const canReinvest = o.canRestake;
    const principalDisplay = formatUnits(o.amount, usdtDecimals, 2);
    const profitDisplay = formatUnits(o.totalProfitUSDT, usdtDecimals, 2);
    const startDisplay = formatTime(o.stakeTime);
    const endDisplay = formatTime(o.maturityTime);
    const statusText = getStatusText(o);
    const statusClass = getStatusClass(o);

    html += `
      <div class="order-item status-${statusClass}">
        <div class="order-header">
          <span>
            <span class="order-id">#${o.orderId}</span>
            <span class="order-product">${getProductText(o.periodDays)}</span>
          </span>
          <span class="status-badge ${statusClass}">${statusText}</span>
        </div>
        <div class="detail-grid">
          <span>本金: <strong>${principalDisplay} USDT</strong></span>
          <span>预期收益: <strong>${profitDisplay} USDT</strong></span>
          <span>开始: <strong>${startDisplay}</strong></span>
          <span>到期: <strong>${endDisplay}</strong></span>
        </div>
        <div class="order-actions">
          ${canRedeem ? `<button class="btn-sm green" onclick="doRedeem(${o.index})">🔄 赎回</button>` : ''}
          ${canReinvest ? `<button class="btn-sm gold" onclick="doReinvest(${o.index}, ${o.periodDays})">🔁 复投</button>` : ''}
          <button class="btn-sm blue" onclick="viewOrder(${o.orderId})">📄 详情</button>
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
    const principal = parseFloat(formatUnits(o.amount, usdtDecimals, 2));
    const profit = parseFloat(formatUnits(o.totalProfitUSDT, usdtDecimals, 2));
    totalPrincipal += principal;
    if (!o.unstaked && !o.restaked) activePrincipal += principal;
    if (o.unstaked || o.restaked) totalProfit += profit;
  }

  $('profileTotalStaked').textContent = totalPrincipal.toFixed(2);
  $('pActiveStake').textContent = activePrincipal.toFixed(2);
  $('pTotalProfit').textContent = totalProfit.toFixed(2);
}

// ================================================================
// 查看订单详情
// ================================================================
window.viewOrder = async function(orderId) {
  if (!stakingContract) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try {
    const o = allOrders.find(x => x.orderId === orderId);
    if (!o) { showToast('错误', '订单不存在', 'error'); return; }
    showToast('📄 订单详情',
      `#${orderId} | ${getProductText(o.periodDays)} | 本金: ${formatUnits(o.amount, usdtDecimals, 2)} USDT | 预期收益: ${formatUnits(o.totalProfitUSDT, usdtDecimals, 2)} USDT | 状态: ${getStatusText(o)}`,
      'info');
  } catch (e) {
    showToast('错误', '订单不存在或加载失败', 'error');
  }
};

// ================================================================
// 赎回（unstake）
// ================================================================
window.doRedeem = async function(index) {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try { await requireSignature(); } catch (e) { showToast('需要签名', e.message, 'error'); return; }

  try {
    showToast('⏳ 赎回中', `正在赎回订单索引 ${index} ...`, 'info');
    const tx = await stakingContract.unstake(index);
    await tx.wait();
    showToast('✅ 赎回成功', '本金已赎回', 'success');
    await loadAllData();
  } catch (err) {
    console.error('赎回失败:', err);
    let msg = err.message || '交易失败';
    if (msg.includes('not matured')) msg = '订单尚未到期';
    else if (msg.includes('already unstaked')) msg = '订单已赎回';
    showToast('赎回失败', msg, 'error');
  }
};

// ================================================================
// 复投（restake） — 需要再授权一份本金
// ================================================================
window.doReinvest = async function(index, periodDays) {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try { await requireSignature(); } catch (e) { showToast('需要签名', e.message, 'error'); return; }

  try {
    const o = allOrders.find(x => x.index === index);
    if (!o) { showToast('错误', '订单不存在', 'error'); return; }
    if (!o.canRestake) {
      showToast('错误', `订单状态为 "${getStatusText(o)}"，无法复投`, 'error');
      return;
    }

    const amountNum = parseFloat(formatUnits(o.amount, usdtDecimals, 2));
    const authorized = await ensureAllowance(amountNum);
    if (!authorized) return;

    const deadline = Math.floor(Date.now() / 1000) + 600;
    const amountOutMin = 0n;
    showToast('⏳ 复投中', `正在复投订单索引 ${index} ...`, 'info');
    const tx = await stakingContract.restake(index, o.amount, periodDays, amountOutMin);
    await tx.wait();
    showToast('✅ 复投成功', '已创建新订单', 'success');
    await loadAllData();
  } catch (err) {
    console.error('复投失败:', err);
    let msg = err.message || '交易失败';
    if (msg.includes('insufficient')) msg = 'USDT 余额不足';
    else if (msg.includes('allowance')) msg = '请先授权 USDT';
    else if (msg.includes('status')) msg = '订单状态不允许复投';
    showToast('复投失败', msg, 'error');
  }
};

// ================================================================
// 批量赎回
// ================================================================
window.batchRedeem = async function() {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try { await requireSignature(); } catch (e) { showToast('需要签名', e.message, 'error'); return; }

  const now = Math.floor(Date.now() / 1000);
  const matured = allOrders.filter(o => o.canUnstake && !o.unstaked && !o.restaked);
  if (matured.length === 0) { showToast('提示', '没有可赎回的订单', 'info'); return; }
  showToast('⏳ 批量赎回', `正在赎回 ${matured.length} 个订单...`, 'info');
  let success = 0;
  for (const o of matured) {
    try {
      const tx = await stakingContract.unstake(o.index);
      await tx.wait();
      success++;
    } catch (e) {
      console.error(`订单 #${o.orderId} 赎回失败:`, e);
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
// 复投链追踪（基于索引向上追溯——ANG 没有直接的 nextOrderId 链）
// 这里实现一个简化版本：通过 restake 后的新订单索引来追踪
// 注意：ANG 合约的 restake 不记录 previousOrderId，这里用数量/时间做简单展示
// ================================================================
window.showReinvestmentChain = async function() {
  const input = $('chainOrderInput');
  const orderId = parseInt(input.value);
  if (!orderId || orderId <= 0) { showToast('输入错误', '请输入有效订单ID', 'error'); return; }
  if (!stakingContract) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try {
    // 找到该订单在 allOrders 中的记录
    const rootOrder = allOrders.find(o => o.orderId === orderId);
    if (!rootOrder) { showToast('错误', '未找到该订单', 'error'); return; }

    // 简单展示：显示当前订单及其状态
    const chain = [];
    chain.push({
      orderId: rootOrder.orderId,
      status: getStatusText(rootOrder),
      product: rootOrder.periodDays,
      principal: formatUnits(rootOrder.amount, usdtDecimals, 2),
      nextOrderId: rootOrder.restaked ? '已复投（新订单）' : '未复投'
    });

    // 如果有复投，可以在 allOrders 中找同用户、同本金、时间更晚的订单作为“新订单”
    if (rootOrder.restaked) {
      const newerOrders = allOrders
        .filter(o => o.orderId > rootOrder.orderId && o.amount === rootOrder.amount)
        .sort((a, b) => a.orderId - b.orderId);
      if (newerOrders.length > 0) {
        const next = newerOrders[0];
        chain.push({
          orderId: next.orderId,
          status: getStatusText(next),
          product: next.periodDays,
          principal: formatUnits(next.amount, usdtDecimals, 2),
          nextOrderId: next.restaked ? '已复投（新订单）' : '未复投'
        });
      }
    }

    const container = $('reinvestmentChain');
    let html = `<div style="font-size:13px;color:var(--text-secondary);margin-bottom:8px;">复投链 (共 ${chain.length} 个订单)</div>`;
    for (let i = 0; i < chain.length; i++) {
      const c = chain[i];
      const arrow = i < chain.length - 1 ? ' ➜ ' : '';
      html += `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:var(--bg-primary);border-radius:6px;margin-bottom:4px;font-size:13px;">
          <span>
            <strong style="color:var(--blue);">#${c.orderId}</strong>
            <span style="color:var(--gold);margin-left:6px;">${getProductText(c.product)}</span>
            <span style="color:var(--text-secondary);margin-left:6px;">${c.status}</span>
            <span style="color:var(--text-muted);margin-left:6px;">${c.principal} USDT</span>
          </span>
          <span style="color:var(--text-secondary);">${c.nextOrderId}${arrow}</span>
        </div>
      `;
    }
    container.innerHTML = html;
  } catch (e) {
    showToast('错误', '查询失败: ' + e.message, 'error');
  }
};

// ================================================================
// 质押提交（stake）
// ================================================================
$('stakeSubmitBtn').addEventListener('click', async () => {
  if (!stakingContract || !userAddress) { showToast('提示', '请先连接钱包', 'warning'); return; }
  try { await requireSignature(); } catch (e) { showToast('需要签名', e.message, 'error'); return; }

  const amount = $('stakeInput').value.trim();
  if (!amount || parseFloat(amount) <= 0) { showToast('输入错误', '请输入有效质押数量', 'error'); return; }

  const min = parseFloat($('minStakeLabel').textContent) || 100;
  const max = parseFloat($('maxStakeLabel').textContent) || 10000;
  const val = parseFloat(amount);
  if (val < min || val > max) {
    showToast('输入错误', `质押数量需在 ${min} - ${max} USDT 之间`, 'error');
    return;
  }

  const authorized = await ensureAllowance(val);
  if (!authorized) return;

  try {
    const amtWei = ethers.parseUnits(amount, usdtDecimals);
    const amountOutMin = 0n;
    $('stakeSubmitBtn').disabled = true;
    $('stakeSubmitBtn').innerHTML = '<span class="spinner"></span> 处理中...';

    const tx = await stakingContract.stake(amtWei, selectedProduct, amountOutMin);
    showToast('⏳ 质押中', `${amount} USDT 已提交`, 'info');
    await tx.wait();
    showToast('✅ 质押成功', `${amount} USDT 已质押`, 'success');
    $('stakeInput').value = '';
    updatePreview();
    await loadAllData();
  } catch (err) {
    console.error('质押失败:', err);
    let msg = err.message || '交易失败';
    if (msg.includes('amount')) msg = '金额超出范围';
    else if (msg.includes('period')) msg = '产品周期错误';
    else if (msg.includes('allowance')) msg = '请先授权 USDT';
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

console.log('🚀 ANG Staking DApp 已加载');
console.log('📋 质押合约:', CONFIG.stakingContract);
console.log('📋 USDT:', CONFIG.usdtToken);
console.log('📋 ANG:', CONFIG.angToken);

window.navigateTo = navigateTo;
window.connectWallet = connectWallet;
window.selectProduct = selectProduct;
