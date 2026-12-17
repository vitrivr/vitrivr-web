import {useState} from "react";
import {VLM_PROMPT_LIMIT, type VlmRerankingSettings, type VlmRerankingSource} from "../../lib/vlm.ts";

const QUICK_RERANK_COUNT = 20;

type Props = {
    value: VlmRerankingSettings;
    onChange: (value: VlmRerankingSettings) => void;
    candidateCount: number;
    disabled: boolean;
    progress: {completed: number; total: number} | null;
    onRerank: (count: number) => void;
};

export function VlmRerankingToggle({value, onChange}: Pick<Props, "value" | "onChange">) {
    return <button className="btn sc-rerankToggle" type="button" aria-expanded={value.enabled}
        aria-controls="vlm-reranking-panel" onClick={() => onChange({...value, enabled: !value.enabled})}>
        Rerank
    </button>;
}

export default function VlmReranking({value, onChange, candidateCount, disabled, progress, onRerank}: Props) {
    const [scope, setScope] = useState("top");
    const hasScope = candidateCount > QUICK_RERANK_COUNT;
    const count = hasScope && scope === "top" ? QUICK_RERANK_COUNT : candidateCount;
    const canRerank = !disabled && !progress && count > 0 && Boolean(value.prompt.trim()) && value.prompt.length <= VLM_PROMPT_LIMIT;

    return <div id="vlm-reranking-panel" hidden={!value.enabled}>
        <form className="sc-rerankForm" aria-label="VLM reranking" onSubmit={event => {
            event.preventDefault();
            if (canRerank) onRerank(count);
        }}>
            <label className="sc-rerankPrompt">Prioritize results that…
                <textarea rows={1} value={value.prompt} maxLength={VLM_PROMPT_LIMIT} disabled={Boolean(progress)}
                    placeholder="Show someone weaving a basket" onChange={event => onChange({...value, prompt: event.target.value})}/>
            </label>
            <label>Score using
                <select aria-label="Score using" value={value.source} disabled={Boolean(progress)} onChange={event => onChange({...value, source: event.target.value as VlmRerankingSource})}>
                    <option value="fast-captions">Fast captions</option>
                    <option value="captions">Full captions</option>
                    <option value="thumbnails">Thumbnails</option>
                </select>
            </label>
            {hasScope && <label>Results
                <select aria-label="Results to rerank" value={scope} disabled={Boolean(progress)} onChange={event => setScope(event.target.value)}>
                    <option value="top">Top {QUICK_RERANK_COUNT}</option>
                    <option value="all">All {candidateCount}</option>
                </select>
            </label>}
            <button className="btn btn-primary" type="submit" data-log-action="query.rerank" disabled={!canRerank}>
                {progress ? "Reranking…" : "Apply reranking"}
            </button>
            <span className="sc-rerankStatus" role="status">{progress ? `${progress.completed} of ${progress.total} processed` :
                !candidateCount ? "Search to get results to rerank." : !hasScope ? `${count} ${count === 1 ? "result" : "results"}` : ""}</span>
        </form>
    </div>;
}
