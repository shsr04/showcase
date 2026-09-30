const { chromium } = require('/home/simon/.config/yarn/global/node_modules/playwright-core');

const URL = 'http://localhost:8788/endurance/?autostart=1&skipIntro=1';
const ORDER = ['Operation', 'Before starting', 'Controls', 'Procedure', 'During work', 'Completion', 'Troubleshooting', 'Technical reference'];

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/opt/google/chrome/chrome',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  try {
    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForFunction(() => document.body.classList.contains('ready'), { timeout: 60000 });
    await page.waitForFunction(() => H.simThread?.mode !== 'worker' || H.simThread.ready, { timeout: 60000 });

    const baseline = await page.evaluate(() => {
      const D = H.ops.docs;
      const operating = D.get('ROBOT-SERVICE');
      const iface = H.ops.catalog.get('ROB_SVC', 1);
      const defs = H.ops.diag.defs();
      const link = H.ops.diag.get('E-LINK-0217');
      return {
        pageIds: ['ROBOT-SERVICE', 'CONTROL-LINK', 'THERM-SERVICE', 'CTRL-LINK', 'POWER-SERVICE'].map((id) => ({ id, exists: !!D.get(id) })),
        operating: operating && {
          id: operating.id,
          title: operating.title,
          sections: (operating.sections || []).map((s) => ({ n: s.n, h: s.h })),
          interfaceCoverage: operating.covers?.interfaces || [],
        },
        interface: iface && { code: iface.code, manual: iface.manual, title: iface.title },
        aliasResolution: H.ops.content.resolveRef?.('IF-ROB-SVC-001') || null,
        linkError: link && { code: link.code, title: link.title, reporter: link.reporter, refs: link.refs },
        diagnosticCount: defs.length,
      };
    });

    await page.evaluate(() => { H.ops.ui.open('doc.robotics'); H.ops.ui.setView('manuals'); });
    await page.locator('#ops-ws [data-k="man:ROBOT-SERVICE"]').click();
    await page.waitForFunction(() => document.querySelector('#ops-ws [data-detail] h1')?.textContent.includes('Service robots'));
    const operatingView = await page.evaluate(() => {
      const detail = document.querySelector('#ops-ws [data-detail]');
      const headings = [...detail.querySelectorAll(':scope > .man > .sec > h2')].map((node) => node.textContent.trim());
      const section = (n) => detail.querySelector(`.man > [data-sec="${n}"]`);
      const tableHeaders = (n) => [...(section(n)?.querySelectorAll('.doc-table thead th') || [])].map((node) => node.textContent.trim());
      const beforeStartingRows = section('2')?.querySelectorAll('.doc-table tbody tr').length || 0;
      const procedureSteps = [...(section('4')?.querySelectorAll('ol.doc-steps > li') || [])].map((node) => node.innerText.trim());
      const bodyFontSize = getComputedStyle(detail.querySelector('.man .body, .man .doc-table td') || detail).fontSize;
      const referenceHeading = [...detail.querySelectorAll('h1,h2,h3,h4')].find((node) => /technical reference/i.test(node.textContent));
      const referenceSection = referenceHeading?.closest('[data-sec], .sec') || null;
      const monoText = [...detail.querySelectorAll('*')].filter((node) => {
        const style = getComputedStyle(node);
        return style.display !== 'none' && /monospace|ui-monospace|consolas|menlo/i.test(style.fontFamily);
      }).slice(0, 12).map((node) => ({ tag: node.tagName, className: node.className?.baseVal || node.className || '', text: node.innerText?.slice(0, 100) || '' }));
      const text = detail.innerText;
      return {
        title: detail.querySelector('h1')?.textContent.trim() || null,
        headings,
        beforeStartingHeaders: tableHeaders('2'),
        beforeStartingRows,
        procedureSteps,
        procedureText: section('4')?.innerText || '',
        troubleshootingHeaders: tableHeaders('7'),
        bodyFontSize,
        technicalReferenceHeadingCount: headings.filter((s) => /technical reference/i.test(s)).length,
        generatedReferenceText: referenceSection?.innerText || '',
        monospacedText: monoText,
        horizontalOverflow: detail.scrollWidth > detail.clientWidth,
      };
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    const horizontalOverflow1280x720 = await page.evaluate(() => {
      const detail = document.querySelector('#ops-ws [data-detail]');
      return !!detail && detail.scrollWidth > detail.clientWidth;
    });

    await page.evaluate(() => H.ops.ui.setView('search'));
    const query = page.locator('#ops-ws input[aria-label="Search"]');
    const runSearch = async (term) => {
      await query.fill(term);
      await page.waitForFunction((value) => {
        const input = document.querySelector('#ops-ws input[aria-label="Search"]');
        const rows = [...document.querySelectorAll('#ops-ws [aria-label="Results"] [data-k]')];
        return input?.value === value && rows.some((node) => node.innerText.toLowerCase().includes(value.toLowerCase()));
      }, term, { timeout: 5000 });
      return page.evaluate(() => [...document.querySelectorAll('#ops-ws [aria-label="Results"] [data-k]')].map((node) => ({
        key: node.getAttribute('data-k'), text: node.innerText.trim(),
      })));
    };
    const aliasResults = await runSearch('IF-ROB-SVC-001');
    const aliasDetail = await page.locator('#ops-ws [data-detail]').innerText();
    const oldSectionResults = await runSearch('ROBOT-SERVICE §8.3');
    const oldSectionQueryValue = await query.inputValue();
    const oldSectionDetail = await page.locator('#ops-ws [data-detail]').innerText();
    const oldSectionTarget = await page.evaluate(() => {
      const target = document.querySelector('#ops-ws [data-detail] [data-sec="4"]');
      return target ? { id: target.getAttribute('data-sec'), heading: target.querySelector('h2')?.textContent.trim() || '', text: target.innerText } : null;
    });

    await page.evaluate(() => { H.ops.ui.open('doc.robotics'); H.ops.ui.setView('manuals'); });
    await page.locator('#ops-ws [data-k="man:DWG-ROBOT-ROUTE-S4"]').click();
    await page.waitForFunction(() => document.querySelector('#ops-ws [data-detail] .doc-table thead th')?.textContent.trim() === 'From');
    const routeDrawing = await page.evaluate(() => {
      const detail = document.querySelector('#ops-ws [data-detail]');
      return {
        headers: [...detail.querySelectorAll('.doc-table thead th')].map((node) => node.textContent.trim()),
        alignedAsciiBlockCount: detail.querySelectorAll('pre.draw').length,
        text: detail.innerText,
      };
    });

    await page.evaluate(() => { H.ops.ui.open('term.ops.main'); H.ops.ui.setView('docindex'); });
    await page.waitForFunction(() => !!document.querySelector('#ops-ws .doc-surface [data-k^="idx:"]'));
    const docIndexTypography = await page.evaluate(() => {
      const main = document.querySelector('#ops-ws .main');
      const cell = main?.querySelector('[data-k^="idx:"] td');
      return {
        hasDocSurfaceClass: main?.classList.contains('doc-surface') || false,
        fontFamily: cell ? getComputedStyle(cell).fontFamily : '',
        fontSize: cell ? getComputedStyle(cell).fontSize : '',
        monospacedText: [...(main?.querySelectorAll('*') || [])].filter((node) => /monospace|ui-monospace|consolas|menlo/i.test(getComputedStyle(node).fontFamily)).map((node) => node.tagName),
      };
    });

    await page.evaluate(() => { H.ops.ui.open('doc.thermal'); H.ops.ui.setView('errors'); });
    await page.waitForFunction(() => document.querySelectorAll('#ops-ws [data-k^="err:"]').length > 0);
    const catalogue = await page.evaluate(() => {
      const main = document.querySelector('#ops-ws .main');
      const entries = [...main.querySelectorAll('[data-k^="err:"]')];
      const registered = new Map(H.ops.diag.defs().map((d) => [d.code, d.title]));
      const headingTexts = [...main.querySelectorAll('h1,h2,h3,h4')].map((node) => node.textContent.trim());
      const monospacedText = [...main.querySelectorAll('*')].filter((node) => {
        const style = getComputedStyle(node);
        return style.display !== 'none' && /monospace|ui-monospace|consolas|menlo/i.test(style.fontFamily);
      }).slice(0, 12).map((node) => ({ tag: node.tagName, className: node.className?.baseVal || node.className || '', text: node.innerText?.slice(0, 100) || '' }));
      return {
        catalogueHeadings: headingTexts.filter((s) => /^Error catalogue\b/i.test(s)),
        genericErrorHeadings: headingTexts.filter((s) => /^ERROR CODES$/i.test(s)),
        monospacedText,
        entryKeys: entries.map((node) => node.getAttribute('data-k')),
        entries: entries.map((node) => {
          const key = node.getAttribute('data-k') || '';
          const code = key.replace(/^err:/, '');
          return {
            code,
            title: registered.get(code) || null,
            headings: [...node.querySelectorAll('h1,h2,h3,h4')].map((heading) => heading.textContent.trim()),
            fields: Object.fromEntries([...node.querySelectorAll('.error-fields > .error-field')].map((field) => [field.querySelector('strong')?.textContent.trim() || '', field.querySelector(':scope > div')?.innerText.trim() || ''])),
            text: node.innerText,
          };
        }),
      };
    });

    await page.evaluate(() => H.ops.ui.setView('search'));
    const errorCode = 'E-LINK-0217';
    const errorCodeResults = await runSearch(errorCode);
    const errorDetail = await page.locator('#ops-ws [data-detail]').innerText();
    const errorTitleResults = await runSearch('acknowledgement unavailable');
    const deviceResults = await runSearch('thermal.controller_b');
    await page.locator('#ops-ws [aria-label="Results"] [data-k]').first().focus();
    await page.keyboard.press('Backspace');
    const backState = await page.evaluate(() => ({
      query: document.querySelector('#ops-ws input[aria-label="Search"]')?.value || '',
      resultKeys: [...document.querySelectorAll('#ops-ws [aria-label="Results"] [data-k]')].map((node) => node.getAttribute('data-k')),
    }));

    await page.evaluate(() => { H.ops.ui.open('doc.thermal'); H.ops.ui.setView('search'); });
    const thermalQuery = page.locator('#ops-ws input[aria-label="Search"]');
    await thermalQuery.fill('THM_CTL');
    await page.waitForTimeout(300);
    const interfaceRow = page.locator('#ops-ws [aria-label="Results"] [data-k^="interface:"]').first();
    const interfaceFound = await interfaceRow.count();
    let interfaceEvidence = { found: interfaceFound > 0 };
    if (interfaceFound) {
      await interfaceRow.click();
      interfaceEvidence = await page.evaluate(() => {
        const detail = document.querySelector('#ops-ws [data-detail]');
        const headings = [...detail.querySelectorAll('h1,h2,h3,h4')].map((node) => node.textContent.trim());
        const linkEntries = [...detail.querySelectorAll('.sec .body strong')].map((node) => node.textContent.trim()).filter((s) => /^E-LINK-0217$/.test(s));
        const catalogCodes = H.ops.catalog.get('THM_CTL', 1)?.members || {};
        const missing = [...new Set(Object.values(catalogCodes).flatMap((m) => m.errors || []))].filter((code) => !H.ops.diag.get(code));
        return {
          headings,
          relatedErrorHeadings: headings.filter((s) => /^Related errors$/i.test(s)),
          genericErrorHeadings: headings.filter((s) => /^ERROR CODES$/i.test(s)),
          linkedErrorDefinitionCount: linkEntries.length,
          missingDefinitionsFromInterface: missing,
          visibleText: detail.innerText,
        };
      });
    }

    const canonicalSectionOrder = operatingView.headings.map((s) => s.replace(/^§\S+\s+/, '').trim());
    const ordered = ORDER.every((label, index) => canonicalSectionOrder[index] === label) && canonicalSectionOrder.length === ORDER.length;
    const entryCodeCounts = catalogue.entryKeys.reduce((acc, key) => (acc[key] = (acc[key] || 0) + 1, acc), {});
    const entryTitlesCorrect = catalogue.entries.every((entry) => entry.title && entry.headings.includes(`${entry.code} · ${entry.title}`));
    const fieldsComplete = catalogue.entries.every((entry) => ['Meaning', 'Possible causes', 'Checks', 'References'].every((label) => entry.text.includes(label)));
    const canonicalAliasRow = aliasResults.find((row) => row.key.startsWith('manual:ROBOT-SERVICE'));
    const aliasRowsUnique = new Set(aliasResults.map((row) => row.key)).size === aliasResults.length;
    const contract = {
      canonicalOperatingPageExists: !!baseline.operating,
      canonicalOperatingSectionOrder: ordered,
      beforeStartingUsesSemanticTable: operatingView.beforeStartingHeaders.join('|') === 'Condition to check|Where/how to check|Blocking indication' && operatingView.beforeStartingRows >= 3,
      procedureGivesActualPlayerActions: operatingView.procedureSteps.length === 4 && /bind\.receiver_b_repair_button/.test(operatingView.procedureText) && /Save/i.test(operatingView.procedureText) && /Leave the terminal/i.test(operatingView.procedureText) && /REPAIR · LINK B/i.test(operatingView.procedureText),
      troubleshootingUsesSymptomCheckActionTable: operatingView.troubleshootingHeaders.join('|') === 'Observed symptom|Check|Next physical action',
      docBodyIs16px: operatingView.bodyFontSize === '16px',
      technicalReferenceIsRenderedOnce: operatingView.technicalReferenceHeadingCount === 1,
      generatedRobotInterfaceReferencePresent: /ROB_SVC/i.test(operatingView.generatedReferenceText) && /replace_module/i.test(operatingView.generatedReferenceText),
      docTextUsesProportionalFont: operatingView.monospacedText.length === 0,
      noHorizontalOverflowAt960x540: !operatingView.horizontalOverflow,
      noHorizontalOverflowAt1280x720: !horizontalOverflow1280x720,
      legacyInterfaceIdResolvesToCanonicalReference: !!canonicalAliasRow && /ROBOT-SERVICE/i.test(aliasDetail) && /technical reference/i.test(aliasDetail) && /ROB_SVC/i.test(aliasDetail),
      legacyInterfaceSearchHasSingleCanonicalResult: aliasResults.length === 1 && aliasRowsUnique && !!canonicalAliasRow && /IF-ROB-SVC-001/i.test(canonicalAliasRow.text),
      oldSectionQueryWasEntered: oldSectionQueryValue === 'ROBOT-SERVICE §8.3',
      oldSectionReferenceResolvesToCanonicalProcedure: oldSectionResults.length === 1 && oldSectionResults[0].text.includes('ROBOT-SERVICE §8.3') && oldSectionTarget?.id === '4' && /^§4\s+Procedure$/.test(oldSectionTarget.heading) && /control-link module replacement/i.test(oldSectionTarget.text),
      robotRouteDrawingUsesLabeledTable: routeDrawing.headers.join('|') === 'From|Via / condition|To' && routeDrawing.alignedAsciiBlockCount === 0 && /comms\.service_connection_b2/.test(routeDrawing.text),
      documentIndexUsesProportionalTypography: docIndexTypography.hasDocSurfaceClass && docIndexTypography.fontFamily && !/monospace|ui-monospace|consolas|menlo/i.test(docIndexTypography.fontFamily) && docIndexTypography.fontSize === '16px' && docIndexTypography.monospacedText.length === 0,
      oneCatalogueHeading: catalogue.catalogueHeadings.length === 1,
      noGenericPerEntryErrorHeading: catalogue.genericErrorHeadings.length === 0,
      oneEntryPerCode: Object.values(entryCodeCounts).every((count) => count === 1),
      entriesUseRegisteredCodeAndTitle: entryTitlesCorrect,
      entriesShowRequiredFields: fieldsComplete,
      errorDetailIncludesConcreteChecks: /CTRL-LINK §4\.1/.test(errorDetail) && /check its supply/i.test(errorDetail),
      catalogueTextUsesProportionalFont: catalogue.monospacedText.length === 0,
      searchFindsCode: errorCodeResults.some((row) => row.key === `error:${errorCode}`),
      searchFindsRegisteredTitle: errorTitleResults.some((row) => row.key === `error:${errorCode}`),
      searchFindsDevice: deviceResults.some((row) => row.key === 'equipment:thermal.controller_b'),
      backPreservesFilterAndResult: backState.query === 'thermal.controller_b' && backState.resultKeys.some((key) => key === 'equipment:thermal.controller_b'),
      sharedInterfaceHasOneRelatedErrorsHeading: interfaceFound > 0 && interfaceEvidence.relatedErrorHeadings?.length === 1,
      sharedCodeIsNotRepeatedAsFullDefinition: interfaceFound > 0 && interfaceEvidence.linkedErrorDefinitionCount <= 1,
    };

    console.log('Fresh browser context: yes; state patches: none; route walk: no; fresh-player result: no');
    console.log('Candidate docs/catalogue evidence:', JSON.stringify({ baseline, operatingView: { title: operatingView.title, headings: operatingView.headings, beforeStartingHeaders: operatingView.beforeStartingHeaders, procedureSteps: operatingView.procedureSteps, troubleshootingHeaders: operatingView.troubleshootingHeaders, bodyFontSize: operatingView.bodyFontSize, technicalReferenceHeadingCount: operatingView.technicalReferenceHeadingCount, generatedReferenceText: operatingView.generatedReferenceText.slice(0, 500), monospacedText: operatingView.monospacedText, horizontalOverflow: operatingView.horizontalOverflow, horizontalOverflow1280x720 }, aliasResults, aliasDetail: aliasDetail.slice(0, 600), oldSectionQueryValue, oldSectionResults, oldSectionTarget, routeDrawing: { headers: routeDrawing.headers, alignedAsciiBlockCount: routeDrawing.alignedAsciiBlockCount, text: routeDrawing.text.slice(0, 600) }, docIndexTypography, catalogue: { catalogueHeadings: catalogue.catalogueHeadings, genericErrorHeadingCount: catalogue.genericErrorHeadings.length, monospacedText: catalogue.monospacedText, entryCount: catalogue.entries.length, duplicateKeys: Object.entries(entryCodeCounts).filter(([, count]) => count > 1), wrongOrMissingEntryTitles: catalogue.entries.filter((entry) => !entry.title || !entry.headings.includes(`${entry.code} · ${entry.title}`)).map(({ code, title, headings }) => ({ code, title, headings })), missingRequiredFields: catalogue.entries.filter((entry) => !['Meaning', 'Possible causes', 'Checks', 'References'].every((label) => entry.text.includes(label))).map(({ code }) => code), entriesWithoutConcreteChecks: catalogue.entries.filter((entry) => entry.fields.Checks === 'No specific checks are registered.').map(({ code }) => code) }, errorCodeResults, errorDetail, errorTitleResults, deviceResults, backState, interfaceEvidence: { ...interfaceEvidence, visibleText: interfaceEvidence.visibleText?.slice(0, 1000) }, pageErrors }, null, 2));
    console.log('G5–G7 candidate contracts:', JSON.stringify(contract, null, 2));
    const failed = Object.entries(contract).filter(([, pass]) => !pass).map(([name]) => name);
    if (failed.length) { console.error('RED contracts:', failed.join('; ')); process.exitCode = 1; }
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
