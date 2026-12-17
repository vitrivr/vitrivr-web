export function captionAnswers(properties?: Record<string, string>) {
    if (!properties) return [];
    return Object.entries(properties).flatMap(([key, question]) => {
        if (!key.startsWith("captionQuestion.") || !key.endsWith(".question")) return [];
        const prefix = key.slice(0, -".question".length);
        const source = properties[`${prefix}.source`];
        return [{key, question, answer: properties[`${prefix}.answer`]?.trim(), caption: properties[`${prefix}.caption`],
            contextual: source === "videoContext", videoEvidence: source === "video" || source === "videoContext"}];
    });
}

/** Keep ordinary and mixed-modality result sets intact. For question results, surface answered shots first. */
export function selectQuestionResults<T extends {properties?: Record<string, string>; parentId?: string; mediaItemName?: string}>(items: T[], includeSceneMatches: boolean) {
    const answers = items.map(item => captionAnswers(item.properties));
    const questionResults = items.length > 0 && answers.every(list => list.length > 0);
    const answered = items.filter((_, index) => answers[index].some(entry => entry.answer));
    const firstQuestion = answers[0]?.[0]?.question;
    const sharedQuestion = firstQuestion && answers.every(list => list.length === 1 && list[0].question === firstQuestion)
        ? firstQuestion : undefined;
    const hasCaptions = answers.some(list => list.some(entry => entry.caption));
    const first = answered[0];
    const evidence = first && captionAnswers(first.properties)[0];
    const sharedEvidence = sharedQuestion && first?.parentId && first.mediaItemName && answered.length > 1 &&
        evidence?.videoEvidence && evidence.answer && evidence.caption && answered.every(item => {
            const entry = captionAnswers(item.properties)[0];
            return item.parentId === first.parentId && entry.answer === evidence.answer && entry.caption === evidence.caption &&
                entry.videoEvidence && entry.contextual === evidence.contextual;
        }) ? {name: first.mediaItemName, caption: evidence.caption, answer: evidence.answer} : undefined;
    return {questionResults, sharedQuestion, sharedEvidence, hasCaptions, answerCount: answered.length,
        visible: questionResults && answered.length && !includeSceneMatches ? answered : items};
}

/** Prefer the sentence containing the answer and keep the original timestamp alongside it. */
export function answerExcerpt(caption: string, answer: string) {
    const lines = caption.trim().split(/\n+/);
    const phrase = answer.toLowerCase();
    const line = lines.find(text => text.toLowerCase().includes(phrase)) ?? lines[0];
    const [, time, passage] = /^(?:(\d+:\d{2})\s+)?(.*)$/.exec(line)!;
    const sentences = passage.split(/(?<=[.!?])\s+(?=[A-Z"“])/);
    const text = sentences.find(sentence => sentence.toLowerCase().includes(phrase)) ?? sentences[0];
    return time ? `${time} · ${text}` : text;
}
