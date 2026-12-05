export function totalCents(lines) {
  if(!Array.isArray(lines))throw new TypeError('lines must be an array');
  return lines.reduce((sum,line)=>{
    if(!Number.isSafeInteger(line.quantity) || line.quantity<0 ||
      !Number.isSafeInteger(line.unitCents) || line.unitCents<0)
      throw new RangeError('invalid line');
    const subtotal=line.quantity*line.unitCents;
    if(!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(sum+subtotal))
      throw new RangeError('total exceeds safe integer range');
    return sum+subtotal;
  },0);
}
