(() => {
  const $ = id => document.getElementById(id);
  const input = $('pdfInput');
  const status = $('pdfStatus');
  const review = $('pdfReview');
  const importButton = input.labels[0];
  const importText = $('pdfImportText');
  const generatingText = $('pdfGeneratingText');

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      status.textContent = 'Choose a PDF file.';
      return;
    }
    status.textContent = '';
    input.disabled = true;
    importButton?.classList.add('is-processing');
    importButton?.setAttribute('aria-busy', 'true');
    importText.hidden = true;
    generatingText.hidden = false;
    try {
      const response = await fetch('/api/digitise', { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Conversion failed.');
      $('pdfTitle').value = file.name.replace(/\.pdf$/i, '');
      $('pdfMarkdown').value = result.markdown || '';
      $('pdfLabels').value = '';
      status.textContent = '';
      review.showModal();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      input.disabled = false;
      importButton?.classList.remove('is-processing');
      importButton?.removeAttribute('aria-busy');
      importText.hidden = false;
      generatingText.hidden = true;
    }
  });

  $('savePdfNote').addEventListener('click', () => {
    const labels = $('pdfLabels').value.split(',').map(value => value.trim()).filter(Boolean);
    document.dispatchEvent(new CustomEvent('scribe:import-note', {
      detail: { title: $('pdfTitle').value.trim(), body: $('pdfMarkdown').value, tags: labels }
    }));
    review.close();
  });
  $('cancelPdfReview').addEventListener('click', () => review.close());
})();
