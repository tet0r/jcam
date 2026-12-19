// File names inside a case packet: safe on Windows, Mac and Linux, and never two the same.
export function packetNamer() {
  const used = new Set();
  return (name, dir = "") => {
    let n = String(name || "file").replace(/[\\/:*?"<>|\x00-\x1f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "-").replace(/\s+/g, " ").trim().replace(/^\.+|[. ]+$/g, "") || "file";
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = "_" + n;
    const m = /(\.[A-Za-z0-9]{1,8})$/.exec(n), ext = m ? m[1] : "", base = n.slice(0, n.length - ext.length).slice(0, 100) || "file";
    let out = dir + base + ext, i = 2;
    while (used.has(out.toLowerCase())) out = `${dir}${base} (${i++})${ext}`;
    used.add(out.toLowerCase()); return out;
  };
}
