'use strict';

function parseStats(text) {
  const lines = String(text).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const normalized = s => s.toLowerCase().replace(/[：:]/g, '').replace(/\s+/g, ' ').trim();
  const number = s => {
    const m = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  };
  const findValue = labels => {
    const wanted = labels.map(normalized);
    const i = lines.findIndex(line => wanted.some(label => normalized(line) === label || normalized(line).startsWith(label + ' ')));
    if (i === -1) return null;
    const sameLine = lines[i].match(/[:：]?\s*(-?[\d,]+(?:\.\d+)?)/);
    if (sameLine) return number(sameLine[1]);
    for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
      const n = number(lines[j]);
      if (n !== null && /^[-\d,.]+$/.test(lines[j])) return n;
    }
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j++) {
      const n = number(lines[j]);
      if (n !== null && /^[-\d,.]+$/.test(lines[j])) return n;
    }
    return null;
  };
  const ratio = lines.map(line => line.match(/\d+(?:\.\d+)?\s*%/)).find(Boolean);
  return {
    deliverySuccessRatio: ratio ? ratio[0].replace(/\s/g, '') : null,
    totalOrders: findValue(['Total Orders', 'Total Parcel', 'Total Parcels', 'Total Shipment', 'Total Shipments']),
    totalDelivery: findValue(['Total Delivery', 'Total Delivered', 'Delivered', 'Successful Delivery']),
    totalCancel: findValue(['Total Cancel', 'Total Cancelled', 'Total Canceled', 'Returned', 'Total Returned'])
  };
}

module.exports = { parseStats };
