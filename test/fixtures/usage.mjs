function encodeVarint(value) {
  let v = BigInt(value);
  const bytes = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (v > 0n);
  return Buffer.from(bytes);
}

function encodeFieldVarint(fieldNum, value) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 0), encodeVarint(value)]);
}

function encodeFieldBytes(fieldNum, buf) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | 2), encodeVarint(buf.length), buf]);
}

export function makeStepMetadata({ tsMs, modelEnum = 1535, input = 50_000, output = 4_000, cacheRead = 200_000, thinking = 1_000 }) {
  const sec = Math.floor(tsMs / 1000);
  const nanos = (tsMs % 1000) * 1_000_000;
  const tsMsg = Buffer.concat([encodeFieldVarint(1, sec), encodeFieldVarint(2, nanos)]);
  const usageMsg = Buffer.concat([
    encodeFieldVarint(1, modelEnum),
    encodeFieldVarint(2, input),
    encodeFieldVarint(3, output),
    encodeFieldVarint(5, cacheRead),
    encodeFieldVarint(10, thinking),
  ]);
  return Buffer.concat([encodeFieldBytes(8, tsMsg), encodeFieldBytes(9, usageMsg)]);
}
