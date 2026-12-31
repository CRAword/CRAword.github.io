(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const page = $('tool-ctcae');
    if (!page) return;

    const searchInput = $('ct-search');
    const socSelect = $('ct-soc');
    const results = $('ct-results');
    const detail = $('ct-detail');
    const count = $('ct-count');

    let meta = null;
    let currentTerm = null;
    let currentRule = null;
    let currentResult = null;
    let currentFacts = {};
    let currentCandidates = [];
    let indicators = [];
    let activeIndicatorCode = null;
    let socSuggestions = [];
    let searchSeq = 0;
    let termSeq = 0;
    let gradeSeq = 0;
    let searchTimer = null;

    const confidenceLabels = { exact: '精确', strong: '较强', possible: '可能' };

    function emptyDetail(title, text) {
        detail.innerHTML = '<div class="ctcae-empty"><strong>' + esc(title) + '</strong><span>' + esc(text) + '</span></div>';
    }

    async function loadMeta() {
        try {
            meta = await api('GET', '/api/tools/ctcae/meta');
            count.textContent = meta.term_count + ' 个术语';
            socSelect.innerHTML = '<option value="">全部系统器官分类</option>' + meta.socs.map(function (item) {
                return '<option value="' + esc(item.soc) + '">' + esc(item.soc_zh || item.soc) + '</option>';
            }).join('');
        } catch (err) {
            count.textContent = '术语库加载失败';
            socSelect.innerHTML = '<option value="">全部分类（加载失败）</option>';
        }
    }

    function resultButtonHtml(item, plain) {
        const active = !activeIndicatorCode && currentTerm && currentTerm.code === item.code;
        return '<button type="button" class="ctcae-candidate' + (active ? ' is-on' : '') + '" data-code="' + esc(item.code) + '">' +
            '<span class="ctcae-candidate-top"><strong>' + esc(item.term_zh) + '</strong>' +
            (plain ? '' : '<span class="ctcae-confidence is-' + esc(item.confidence) + '">' + esc(confidenceLabels[item.confidence] || '候选') + '</span>') + '</span>' +
            '<span class="ctcae-candidate-en">' + esc(item.term) + '</span>' +
            (plain ? '' : '<span class="ctcae-candidate-meta">' + esc(item.soc_zh || item.soc) + '</span>') +
            (!plain && item.matched && item.matched !== item.term_zh && item.matched !== item.term
                ? '<span class="ctcae-matched">命中：' + esc(item.matched) + '</span>' : '') +
            '</button>';
    }

    function socSuggestionsHtml() {
        return '<div class="ctcae-soc-fallback"><div class="ctcae-soc-fallback-head">' +
            '<strong>未匹配到明确术语</strong><span>可以按系统器官分类浏览</span></div>' +
            '<div class="ctcae-soc-list">' + socSuggestions.map(function (item) {
                return '<button type="button" class="ctcae-soc-chip" data-soc="' + esc(item.soc) + '">' +
                    '<span class="ctcae-soc-chip-zh">' + esc(item.soc_zh || item.soc) + '</span>' +
                    '<span class="ctcae-soc-chip-en">' + esc(item.soc) + '</span></button>';
            }).join('') + '</div>' +
            '<div class="ctcae-soc-note">也可以换用更具体的症状或指标名称。</div></div>';
    }

    function indicatorBadge(item) {
        const grading = item.grading;
        if (!grading) return { label: '待定', cls: 'is-idle' };
        if (grading.grade) {
            return {
                label: (grading.status === 'provisional' ? '暂定 ' : '') + grading.grade + ' 级',
                cls: grading.status === 'provisional' ? 'is-warn' : 'is-graded'
            };
        }
        if (grading.status === 'insufficient') return { label: '待补', cls: 'is-warn' };
        if (grading.status === 'not_met') return { label: '未达', cls: 'is-idle' };
        return { label: '待定', cls: 'is-idle' };
    }

    function indicatorSummary(item) {
        const fields = (item.rule && item.rule.fields) || [];
        const valueField = fields.find(function (field) { return field.key === 'value'; });
        const value = item.facts && item.facts.value;
        if (valueField && value !== undefined && value !== null && value !== '') {
            const unitField = fields.find(function (field) { return field.key === 'unit'; });
            let unit = '';
            if (unitField) {
                unit = item.facts.unit ? optionLabel(unitField, item.facts.unit) : '待补单位';
            } else if (valueField.unit) {
                unit = valueField.unit;
            }
            return valueField.label + ' ' + value + (unit ? ' ' + unit : '');
        }
        return '打开补充定级依据';
    }

    function indicatorCardHtml(item) {
        const state = indicatorBadge(item);
        const active = item.code === activeIndicatorCode;
        return '<button type="button" class="ctcae-indicator' + (active ? ' is-on' : '') + '" data-code="' + esc(item.code) + '">' +
            '<span class="ctcae-indicator-top"><strong>' + esc(item.selected.term_zh) + '</strong>' +
            '<span class="ctcae-indicator-state ' + state.cls + '">' + esc(state.label) + '</span></span>' +
            '<span class="ctcae-indicator-en">' + esc(item.selected.term) + '</span>' +
            '<span class="ctcae-indicator-summary">' + esc(indicatorSummary(item)) + '</span>' +
            '</button>';
    }

    function renderResults(items, indicatorItems) {
        const list = indicatorItems || [];
        const codes = new Set(list.map(function (item) { return item.code; }));
        const others = (items || []).filter(function (item) { return !codes.has(item.code); });
        if (!list.length && !others.length) {
            if (socSuggestions.length) {
                results.innerHTML = socSuggestionsHtml();
                count.textContent = '常用分类';
                return;
            }
            results.innerHTML = '<div class="ctcae-list-empty">没有找到匹配术语。<br>试试中文名、英文名或更短的关键词。</div>';
            count.textContent = '0 个结果';
            return;
        }
        let html = '';
        if (list.length) {
            html += '<div class="ctcae-group-head"><span>识别到 ' + list.length + ' 个指标</span><span>分别定级</span></div>';
            html += list.map(indicatorCardHtml).join('');
        }
        if (others.length) {
            if (list.length) {
                html += '<div class="ctcae-group-head"><span>其他相关术语</span><span>' + others.length + ' 个</span></div>';
            }
            html += others.map(function (item) { return resultButtonHtml(item); }).join('');
        }
        results.innerHTML = html;
        count.textContent = list.length
            ? list.length + ' 个指标' + (others.length ? ' · ' + others.length + ' 个术语' : '')
            : others.length + ' 个结果';
    }

    function refreshIndicatorCard(code) {
        const item = indicators.find(function (entry) { return entry.code === String(code); });
        if (!item) return;
        const card = Array.from(results.querySelectorAll('.ctcae-indicator')).find(function (node) {
            return node.dataset.code === String(code);
        });
        if (card) card.outerHTML = indicatorCardHtml(item);
    }

    function activeIndicator() {
        return indicators.find(function (item) { return item.code === activeIndicatorCode; }) || null;
    }

    function updateActiveIndicator(facts, grading) {
        const item = activeIndicator();
        if (!item) return;
        item.facts = facts || {};
        item.grading = grading;
        refreshIndicatorCard(item.code);
    }

    function syncActiveSelection() {
        const code = currentTerm ? String(currentTerm.code) : '';
        results.querySelectorAll('.ctcae-candidate').forEach(function (node) {
            node.classList.toggle('is-on', !activeIndicatorCode && node.dataset.code === code);
        });
        results.querySelectorAll('.ctcae-indicator').forEach(function (node) {
            node.classList.toggle('is-on', !!activeIndicatorCode && node.dataset.code === activeIndicatorCode);
        });
    }

    async function runSearch() {
        const seq = ++searchSeq;
        const detailSeq = ++termSeq;
        const query = searchInput.value.trim();
        currentCandidates = [];
        indicators = [];
        activeIndicatorCode = null;
        socSuggestions = [];
        if (!query) {
            results.innerHTML = '<div class="ctcae-list-empty">输入术语、常见说法或指标后检索。<br>例如：拉肚子、WBC 2.9 + ANC 0.8</div>';
            count.textContent = meta ? meta.term_count + ' 个术语' : '850 个术语';
            currentTerm = null;
            currentRule = null;
            currentResult = null;
            currentFacts = {};
            emptyDetail('输入术语、常见说法或指标', '例如：拉肚子、WBC 2.9 + ANC 0.8。识别到多个指标时会分别生成卡片。');
            return;
        }
        results.innerHTML = '<div class="ctcae-list-empty">检索中…</div>';
        try {
            const payload = { description: query };
            if (socSelect.value) payload.soc = socSelect.value;
            const data = await api('POST', '/api/tools/ctcae/analyze', payload);
            if (seq !== searchSeq) return;
            currentCandidates = data.candidates || [];
            socSuggestions = data.soc_suggestions || [];
            indicators = (data.indicators || []).map(function (entry) {
                return {
                    code: entry.selected.code,
                    selected: entry.selected,
                    matched: entry.matched || '',
                    facts: entry.facts || {},
                    rule: entry.rule || null,
                    grading: entry.grading || null
                };
            });
            renderResults(currentCandidates, indicators);
            if (termSeq !== detailSeq) return;
            if (indicators.length) {
                await openIndicator(indicators[0].code);
            } else if (data.selected) {
                const facts = data.facts || {};
                const grading = Object.keys(facts).some(function (key) { return facts[key] !== 'not_applicable'; }) ? data.grading : null;
                await loadTerm(data.selected.code, facts, grading);
            } else {
                currentTerm = null;
                currentRule = null;
                currentResult = null;
                currentFacts = {};
                const hasSocs = !!socSuggestions.length;
                emptyDetail(data.ambiguous ? '匹配到多个术语' : '未找到明确术语',
                    data.ambiguous ? '已列出相关候选，请在左侧选择最准确的一项。'
                        : hasSocs ? '可从左侧常用分类浏览，或换用更具体的症状、指标名称。'
                            : '可换关键词，或清除系统器官分类筛选；也可直接输入指标和数值。');
            }
        } catch (err) {
            if (seq === searchSeq) {
                results.innerHTML = '<div class="ctcae-list-empty is-error">' + esc(err.message) + '</div>';
                count.textContent = '检索失败';
                if (termSeq === detailSeq) emptyDetail('检索失败', err.message);
            }
        }
    }

    function fieldValue(facts, field) {
        if (Object.prototype.hasOwnProperty.call(facts, field.key)) return facts[field.key];
        if (field.kind === 'radio' || field.kind === 'select') return 'unknown';
        return '';
    }

    function fieldHtml(field, facts) {
        const value = fieldValue(facts, field);
        const name = 'fact-' + field.key;
        const labelId = 'ct-label-' + field.key;
        let control = '';
        if (field.kind === 'number') {
            control = '<div class="ctcae-number-wrap"><input class="input" type="number" min="0" step="any" inputmode="decimal" name="' + name + '" data-fact="' + field.key + '" aria-labelledby="' + labelId + '" value="' + esc(value) + '" placeholder="' + esc(field.placeholder || '') + '">' +
                (field.unit ? '<span>' + esc(field.unit) + '</span>' : '') + '</div>';
        } else if (field.kind === 'select') {
            const hasUnknown = field.options.some(function (option) { return option.value === 'unknown'; });
            const placeholder = hasUnknown ? '' : '<option value="">请选择</option>';
            control = '<select class="input" name="' + name + '" data-fact="' + field.key + '" aria-labelledby="' + labelId + '">' + placeholder + field.options.map(function (option) {
                return '<option value="' + esc(option.value) + '"' + (String(value) === option.value ? ' selected' : '') + '>' + esc(option.label) + '</option>';
            }).join('') + '</select>';
        } else {
            control = '<div class="ctcae-radio-group" role="radiogroup" aria-label="' + esc(field.label) + '">' + field.options.map(function (option) {
                return '<label class="ctcae-radio"><input type="radio" name="' + name + '" data-fact="' + field.key + '" value="' + esc(option.value) + '"' + (String(value) === option.value ? ' checked' : '') + '><span>' + esc(option.label) + '</span></label>';
            }).join('') + '</div>';
        }
        return '<div class="field ctcae-field" data-field="' + field.key + '"><span class="field-label" id="' + labelId + '">' + esc(field.label) + '</span>' + control +
            (field.hint ? '<span class="ctcae-field-hint">' + esc(field.hint) + '</span>' : '') + '</div>';
    }

    function criteriaHtml(term) {
        const fallbackGrades = new Set((term.zh_fallback && term.zh_fallback.grades) || []);
        const grades = term.grades_zh || term.grades;
        return '<section class="ctcae-criteria"><div class="ctcae-criteria-head">官方 1–5 级标准</div>' +
            '<div class="ctcae-criteria-list">' + grades.map(function (criterion, index) {
                return '<div class="ctcae-criterion-row" data-grade="' + (index + 1) + '"><span class="ctcae-grade">' + (index + 1) + ' 级</span>' +
                    '<span class="ctcae-criterion-text">' + (criterion ? esc(criterion) : '<i>该术语无此等级</i>') +
                    (fallbackGrades.has(index + 1) ? '<i class="ctcae-source-fallback">英文原文</i>' : '') + '</span></div>';
            }).join('') + '</div></section>';
    }

    function originalHtml(term) {
        return '<details class="ctcae-original"><summary>查看英文原文</summary>' +
            '<div class="ctcae-original-list">' + term.grades.map(function (criterion, index) {
                return '<div class="ctcae-original-grade"><b>' + (index + 1) + ' 级</b><span>' +
                    (criterion ? esc(criterion) : '该术语无此等级') + '</span></div>';
            }).join('') + '</div>' +
            (term.definition ? '<div class="ctcae-original-note"><b>Definition</b>' + esc(term.definition) + '</div>' : '') +
            (term.nav ? '<div class="ctcae-original-note"><b>Navigational Note</b>' + esc(term.nav) + '</div>' : '') +
            '</details>';
    }

    function notesHtml(term) {
        const fallback = term.zh_fallback || {};
        const definition = term.definition_zh || term.definition;
        const nav = term.nav_zh || term.nav;
        const navLabel = nav && nav.startsWith('译者建议') ? '译者说明' : '引申注释';
        return '<details class="ctcae-notes"><summary>术语定义与引申注释</summary>' +
            (definition ? '<div><b>定义' + (fallback.definition ? '（英文原文）' : '') + '</b><p>' + esc(definition) + '</p></div>' : '') +
            (nav ? '<div><b>' + navLabel + (fallback.nav ? '（英文原文）' : '') + '</b><p>' + esc(nav) + '</p></div>' : '') +
            (!definition && !nav ? '<div>官方未提供定义或引申注释。</div>' : '') + '</details>' + originalHtml(term);
    }

    function renderDetail(term, rule, facts) {
        currentTerm = term;
        currentRule = rule;
        currentResult = null;
        currentFacts = facts || {};
        detail.innerHTML = '<div class="ctcae-detail-inner">' +
            '<header class="ctcae-detail-head"><div><div class="ctcae-term-line"><h2>' + esc(term.term_zh) + '</h2>' +
            (rule ? '<span class="ctcae-support is-on">支持辅助定级</span>' : '<span class="ctcae-support">仅查标准</span>') + '</div>' +
            '<div class="ctcae-term-en">' + esc(term.term) + '</div>' +
            '<div class="ctcae-term-meta">' + esc(term.soc_zh || term.soc) + ' · MedDRA LLT ' + esc(term.code) + '</div></div></header>' +
            '<div id="ct-grading"></div>' +
            (rule ? '<form class="ctcae-grade-form" id="ct-grade-form" novalidate><div class="ctcae-section-title">定级依据</div>' +
                '<div class="ctcae-fields">' + rule.fields.map(function (field) { return fieldHtml(field, facts || {}); }).join('') + '</div>' +
                '<div class="ctcae-form-actions"><span>可直接修改；缺失信息会在结果中提示。</span><button type="submit" class="btn btn-primary btn-sm" id="ct-grade-submit">生成分级建议</button></div></form>'
                : '<div class="ctcae-unsupported">该术语暂未实现自动定级。以下为 NCI 官方完整标准，请结合临床信息人工判定。</div>') +
            criteriaHtml(term) +
            notesHtml(term) +
            '<div class="ctcae-rule-note">分号表示“或”；同时符合多个等级时取最高适用等级。中文版未收录的内容以英文原文补齐；中英文不一致时以 NCI 英文原文为准。</div>' +
            '</div>';
        $('ct-grade-form')?.addEventListener('submit', submitGrade);
        renderResult();
    }

    function missingLabels(result) {
        if (!result || !currentRule) return [];
        return (result.missing || []).map(function (key) {
            const field = currentRule.fields.find(function (item) { return item.key === key; });
            return field ? field.label : key;
        });
    }

    function optionLabel(field, value) {
        const option = (field.options || []).find(function (item) { return String(item.value) === String(value); });
        return option ? option.label : String(value);
    }

    function factValueText(field, value) {
        if (field.kind === 'select' || field.kind === 'radio') return optionLabel(field, value);
        return String(value) + (field.unit ? ' ' + field.unit : '');
    }

    function recognizedHtml() {
        if (!currentRule || !currentResult) return '';
        const items = currentRule.fields.reduce(function (list, field) {
            if (!Object.prototype.hasOwnProperty.call(currentFacts, field.key)) return list;
            const value = currentFacts[field.key];
            if (value === null || value === undefined || value === '' || value === 'unknown') return list;
            list.push('<span><b>' + esc(field.label) + '</b>' + esc(factValueText(field, value)) + '</span>');
            return list;
        }, []);
        if (!items.length) return '';
        return '<div class="ctcae-recognized"><b>已识别依据</b><div>' + items.join('') + '</div></div>';
    }

    function renderResult() {
        const host = $('ct-grading');
        if (!host) return;
        detail.querySelectorAll('.ctcae-field').forEach(function (field) {
            field.classList.toggle('is-missing', !!currentResult && (currentResult.missing || []).includes(field.dataset.field));
        });
        detail.querySelectorAll('.ctcae-criterion-row').forEach(function (row) {
            row.classList.toggle('is-hit', !!currentResult && !!currentResult.grade && String(currentResult.grade) === row.dataset.grade);
        });
        if (!currentResult) {
            host.innerHTML = currentRule ? '<div class="ctcae-result-placeholder">补充定级依据后，这里会显示建议等级、命中标准和待补项。</div>' : '';
            return;
        }
        const result = currentResult;
        let stateClass = '';
        let title = '';
        let body = '';
        if (result.grade) {
            stateClass = result.status === 'provisional' ? ' is-warn' : ' is-graded';
            title = (result.status === 'provisional' ? '系统建议：暂定 ' : '系统建议 ') + result.grade + ' 级';
            body = '<div class="ctcae-result-basis"><b>命中标准（中文）</b><p>' + esc(result.criterion_zh || '') + '</p></div>' +
                '<details class="ctcae-result-original"><summary>查看命中的英文标准</summary><p class="ctcae-official">' + esc(result.criterion || '') + '</p></details>';
        } else {
            stateClass = result.status === 'insufficient' ? ' is-warn' : '';
            title = result.status === 'insufficient' ? '信息不足，暂不能定级'
                : result.status === 'not_met' ? '未达到分级标准' : '暂不支持自动定级';
            body = result.message ? '<p>' + esc(result.message) + '</p>' : '';
        }
        body += recognizedHtml();
        const missing = missingLabels(result);
        if (missing.length) {
            body += '<div class="ctcae-missing"><b>还需确认</b><div>' + missing.map(function (label) {
                return '<span>' + esc(label) + '</span>';
            }).join('') + '</div></div>';
        }
        host.innerHTML = '<div class="ctcae-result' + stateClass + '"><div class="ctcae-result-title">' + esc(title) + '</div>' + body +
            '<div class="ctcae-result-disclaimer">本结果由本地规则生成，仅作分级辅助，需由研究者或医学人员确认。</div></div>';
    }

    async function openIndicator(code) {
        const item = indicators.find(function (entry) { return entry.code === String(code); });
        if (!item) return;
        activeIndicatorCode = item.code;
        syncActiveSelection();
        await loadTerm(item.code, item.facts, item.grading);
    }

    async function browseSoc(soc) {
        const seq = ++searchSeq;
        const detailSeq = ++termSeq;
        results.innerHTML = '<div class="ctcae-list-empty">读取分类…</div>';
        try {
            const data = await api('GET', '/api/tools/ctcae/soc-terms?soc=' + encodeURIComponent(soc));
            if (seq !== searchSeq) return;
            currentCandidates = data.terms || [];
            indicators = [];
            activeIndicatorCode = null;
            currentTerm = null;
            currentRule = null;
            currentResult = null;
            currentFacts = {};
            if (termSeq !== detailSeq) return;
            results.innerHTML = '<div class="ctcae-group-head"><span>' + esc(data.soc_zh || data.soc) + '</span>' +
                '<button type="button" class="ctcae-back-socs" data-action="soc-back">更换分类</button></div>' +
                currentCandidates.map(function (item) { return resultButtonHtml(item, true); }).join('');
            count.textContent = currentCandidates.length + ' 个术语';
            emptyDetail(data.soc_zh || data.soc, '从左侧选择术语查看定义和 1–5 级标准。');
            syncActiveSelection();
        } catch (err) {
            if (seq === searchSeq) {
                results.innerHTML = '<div class="ctcae-list-empty is-error">' + esc(err.message) + '</div>';
                count.textContent = '分类读取失败';
                if (termSeq === detailSeq) emptyDetail('分类读取失败', err.message);
            }
        }
    }

    function showSocSuggestions() {
        if (!socSuggestions.length) return;
        ++termSeq;
        ++gradeSeq;
        currentCandidates = [];
        indicators = [];
        activeIndicatorCode = null;
        currentTerm = null;
        currentRule = null;
        currentResult = null;
        currentFacts = {};
        results.innerHTML = socSuggestionsHtml();
        count.textContent = '常用分类';
        syncActiveSelection();
        emptyDetail('未找到明确术语', '可从左侧常用分类浏览，或换用更具体的症状、指标名称。');
    }

    async function loadTerm(code, facts, grading) {
        const seq = ++termSeq;
        detail.innerHTML = '<div class="ctcae-list-empty">读取术语标准…</div>';
        try {
            const data = await api('GET', '/api/tools/ctcae/terms/' + encodeURIComponent(code));
            if (seq !== termSeq) return;
            renderDetail(data.term, data.rule, facts || {});
            currentResult = grading && grading.status !== 'unsupported' ? grading : null;
            renderResult();
            syncActiveSelection();
        } catch (err) {
            if (seq === termSeq) emptyDetail('术语读取失败', err.message);
        }
    }

    function collectFacts() {
        const facts = {};
        detail.querySelectorAll('[data-fact]').forEach(function (input) {
            if (input.type === 'radio' && !input.checked) return;
            facts[input.dataset.fact] = input.value;
        });
        return facts;
    }

    async function submitGrade(event) {
        event.preventDefault();
        if (!currentTerm || !currentRule) return;
        const seq = ++gradeSeq;
        const button = $('ct-grade-submit');
        currentFacts = collectFacts();
        button.disabled = true;
        button.textContent = '计算中…';
        try {
            const data = await api('POST', '/api/tools/ctcae/grade', { code: currentTerm.code, facts: currentFacts });
            if (seq !== gradeSeq || !currentTerm || currentTerm.code !== data.term.code) return;
            currentResult = data;
            updateActiveIndicator(currentFacts, data);
            renderResult();
            $('ct-grading').scrollIntoView({ block: 'nearest' });
        } catch (err) {
            if (seq === gradeSeq) {
                currentResult = { status: 'insufficient', message: err.message, missing: [] };
                updateActiveIndicator(currentFacts, currentResult);
                renderResult();
            }
        } finally {
            if (seq === gradeSeq && $('ct-grade-submit')) {
                $('ct-grade-submit').disabled = false;
                $('ct-grade-submit').textContent = '生成分级建议';
            }
        }
    }

    function clearAll() {
        ++termSeq;
        ++gradeSeq;
        searchInput.value = '';
        socSelect.value = '';
        currentTerm = null;
        currentRule = null;
        currentResult = null;
        currentFacts = {};
        currentCandidates = [];
        indicators = [];
        activeIndicatorCode = null;
        socSuggestions = [];
        runSearch();
        searchInput.focus();
    }

    results.addEventListener('click', function (event) {
        const socChip = event.target.closest('.ctcae-soc-chip');
        if (socChip) {
            browseSoc(socChip.dataset.soc);
            return;
        }
        if (event.target.closest('[data-action="soc-back"]')) {
            showSocSuggestions();
            return;
        }
        const indicator = event.target.closest('.ctcae-indicator');
        if (indicator) {
            openIndicator(indicator.dataset.code);
            return;
        }
        const item = event.target.closest('.ctcae-candidate');
        if (item) {
            activeIndicatorCode = null;
            syncActiveSelection();
            loadTerm(item.dataset.code);
        }
    });

    detail.addEventListener('input', function (event) {
        if (!event.target.matches('[data-fact]')) return;
        currentResult = null;
        currentFacts = collectFacts();
        ++gradeSeq;
        updateActiveIndicator(currentFacts, null);
        renderResult();
        const button = $('ct-grade-submit');
        if (button) {
            button.disabled = false;
            button.textContent = '生成分级建议';
        }
    });
    detail.addEventListener('change', function (event) {
        if (!event.target.matches('[data-fact]')) return;
        currentResult = null;
        currentFacts = collectFacts();
        ++gradeSeq;
        updateActiveIndicator(currentFacts, null);
        renderResult();
    });

    searchInput.addEventListener('input', function () {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, 220);
    });
    searchInput.addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            clearTimeout(searchTimer);
            runSearch();
        }
    });
    socSelect.addEventListener('change', runSearch);
    $('ct-clear').addEventListener('click', clearAll);

    emptyDetail('输入术语、常见说法或指标', '例如：拉肚子、WBC 2.9 + ANC 0.8。识别到多个指标时会分别生成卡片。');
    results.innerHTML = '<div class="ctcae-list-empty">输入术语、常见说法或指标后检索。<br>例如：拉肚子、WBC 2.9 + ANC 0.8</div>';
    loadMeta();
})();
