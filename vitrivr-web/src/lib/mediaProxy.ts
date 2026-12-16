/** Route configured media through a same-origin capture proxy; leave unrelated URLs alone. */
export function mediaCaptureUrl(url: string, mediaBase: string | (string | undefined)[], proxyBase: string): string {
    if (!proxyBase) return url;
    let source: URL;
    try {
        source = new URL(url);
    } catch {
        return url;
    }
    for (const base of typeof mediaBase === "string" ? [mediaBase] : mediaBase) {
        if (!base) continue;
        try {
            const configured = new URL(base);
            const prefix = configured.pathname.replace(/\/$/, "");
            if (source.origin === configured.origin && source.pathname.startsWith(`${prefix}/`)) {
                return `${proxyBase.replace(/\/$/, "")}${source.pathname}${source.search}`;
            }
        } catch { continue; }
    }
    return url;
}
