// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResponseDialog } from '@/components/dashboard/response-dialog';

afterEach(cleanup);

const setup = (current: Parameters<typeof ResponseDialog>[0]['current'] = null) => {
  const props = {
    onSave: vi.fn().mockResolvedValue(undefined),
    onReset: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
  };
  render(<ResponseDialog open current={current} {...props} />);
  return props;
};

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('ResponseDialog', () => {
  it('saves the configured response and closes', async () => {
    const { onSave, onClose } = setup();
    type('Status', '201');
    type('Delay (ms)', '100');
    fireEvent.click(screen.getByRole('button', { name: /Add header/ }));
    type('Header 1 name', 'Content-Type');
    type('Header 1 value', 'application/json');
    type('Body', '{"ok":true}');
    fireEvent.click(screen.getByRole('button', { name: 'Save response' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({
      status: 201,
      headers: { 'Content-Type': 'application/json' },
      body: '{"ok":true}',
      delayMs: 100,
    });
  });

  it('explains validation problems without calling the server', () => {
    const { onSave } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Add header/ }));
    type('Header 1 name', 'Set-Cookie');
    type('Header 1 value', 'a=b');
    type('Status', '99');
    fireEvent.click(screen.getByRole('button', { name: 'Save response' }));

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('status');
    expect(alert.textContent).toContain('header is not allowed');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('shows the server error and stays open when saving fails', async () => {
    const { onSave, onClose } = setup();
    onSave.mockRejectedValue(new Error('Too many requests.'));
    fireEvent.click(screen.getByRole('button', { name: 'Save response' }));
    await screen.findByText('Too many requests.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('starts from the current configuration and can reset it', async () => {
    const { onReset, onClose } = setup({
      status: 418,
      headers: { 'x-demo': '1' },
      body: 'teapot',
      delayMs: 0,
    });
    expect((screen.getByLabelText('Status') as HTMLInputElement).value).toBe('418');
    expect((screen.getByLabelText('Header 1 name') as HTMLInputElement).value).toBe('x-demo');
    expect((screen.getByLabelText('Body') as HTMLTextAreaElement).value).toBe('teapot');

    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('disables reset when the bin already uses the default', () => {
    setup(null);
    expect(
      (screen.getByRole('button', { name: 'Reset to default' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('removes a header row', () => {
    setup({ status: 200, headers: { 'x-a': '1', 'x-b': '2' }, body: '', delayMs: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Remove header 1' }));
    expect((screen.getByLabelText('Header 1 name') as HTMLInputElement).value).toBe('x-b');
    expect(screen.queryByLabelText('Header 2 name')).toBeNull();
  });
});
