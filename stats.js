'use strict';

function parseStats(text) {
  const lines = String(text).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const normalized = s => s.toLowerCase().replace(/\s+/g, ' ').replace(/[:：]$/, '');
  const findValue = labels => {
    const wanted = labels.map(normalized);
    const i = lines.findIndex(line => wanted.includes(normalized(line)));
    if (i === -1) return null;
    for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
      const match = lines[j].replace(/,/g, '').match(/^(\d+)$/);
      if (match) return Number(match[1]);
    }
    return null;
  };
  const ratio = lines.find(line => /^\d+(?:\.\d+)?\s*%$/.test(line));
  return {
    deliverySuccessRatio: ratio ? ratio.replace(/\s/g, '') : null,
    totalOrders: findValue(['Total Orders']),
    totalDelivery: findValue(['Total Delivery', 'Total Delivered']),
    totalCancel: findValue(['Total Cancel', 'Total Cancelled', 'Total Canceled'])
  };
}

module.exports = { parseStats };
