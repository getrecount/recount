import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SearchBar from './SearchBar';
import { MAX_META_FILTERS } from '@/utils/metaFilters';

const META_KEYS = ['env', 'customer', 'region'];
const MANY_META_KEYS = [
  'env',
  'customer',
  'region',
  'version',
  'service',
  'team'
];

afterEach(() => {
  vi.useRealTimers();
});

describe('SearchBar', () => {
  describe('the filter limit', () => {
    const filters = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        key: `k${i % 5}`,
        value: `v${i}`
      }));

    it('stops offering another filter at the limit, and says why', () => {
      render(
        <SearchBar
          metaKeys={META_KEYS}
          metaFilters={filters(MAX_META_FILTERS)}
          onMetaFiltersChange={vi.fn()}
        />
      );
      const add = screen.getByRole('button', { name: 'Add filter' });
      expect(add).toBeDisabled();
      expect(add).toHaveAccessibleDescription(
        `That's the most filters one search can use (${MAX_META_FILTERS}). Remove one to add another.`
      );
    });

    it('offers one more below it', () => {
      render(
        <SearchBar
          metaKeys={META_KEYS}
          metaFilters={filters(MAX_META_FILTERS - 1)}
          onMetaFiltersChange={vi.fn()}
        />
      );
      expect(screen.getByRole('button', { name: 'Add filter' })).toBeEnabled();
      expect(screen.queryByText(/most filters one search/)).toBeNull();
    });

    // Repeats from a hand-edited URL apply once, so count once.
    it('counts a repeated filter once', () => {
      const repeated = filters(MAX_META_FILTERS - 1);
      render(
        <SearchBar
          metaKeys={META_KEYS}
          metaFilters={[...repeated, repeated[0]]}
          onMetaFiltersChange={vi.fn()}
        />
      );
      expect(screen.getByRole('button', { name: 'Add filter' })).toBeEnabled();
    });
  });

  describe('filters on the same key and across keys', () => {
    const filters = [
      { key: 'country', value: 'AU' },
      { key: 'customer', value: 'ACME' },
      { key: 'country', value: 'NZ' }
    ];

    it("shows a key's values in one chip, either-or", () => {
      render(<SearchBar metaFilters={filters} />);
      const chip = screen.getByText('country').parentElement!;
      expect(chip.textContent).toBe('countryAUorNZ');
    });

    it('takes out just the value whose X is clicked', async () => {
      const onMetaFiltersChange = vi.fn();
      render(
        <SearchBar
          metaFilters={filters}
          onMetaFiltersChange={onMetaFiltersChange}
        />
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Remove country: AU' })
      );
      expect(onMetaFiltersChange).toHaveBeenCalledWith([
        { key: 'customer', value: 'ACME' },
        { key: 'country', value: 'NZ' }
      ]);
    });

    it('switches between all and any from the word joining two keys', async () => {
      const onMatchChange = vi.fn();
      const { rerender } = render(
        <SearchBar metaFilters={filters} onMatchChange={onMatchChange} />
      );
      await userEvent.click(
        screen.getByRole('button', { name: /^Matching all filters/ })
      );
      expect(onMatchChange).toHaveBeenLastCalledWith('any');

      rerender(
        <SearchBar
          metaFilters={filters}
          match="any"
          onMatchChange={onMatchChange}
        />
      );
      await userEvent.click(
        screen.getByRole('button', { name: /^Matching any filter/ })
      );
      expect(onMatchChange).toHaveBeenLastCalledWith('all');
    });

    it('has nothing to switch with one key', () => {
      render(
        <SearchBar
          metaFilters={[
            { key: 'country', value: 'AU' },
            { key: 'country', value: 'NZ' }
          ]}
          onMatchChange={vi.fn()}
        />
      );
      expect(screen.queryByRole('button', { name: /^Matching/ })).toBeNull();
    });
  });

  it('can be filters only', async () => {
    render(<SearchBar showName={false} metaKeys={META_KEYS} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    expect(screen.getByText('Filter by')).toBeInTheDocument();
  });

  describe('name search', () => {
    it('renders with default placeholder', () => {
      render(<SearchBar />);
      expect(
        screen.getByPlaceholderText('Search by name...')
      ).toBeInTheDocument();
    });

    it('renders with custom placeholder', () => {
      render(<SearchBar placeholder="Find a trace..." />);
      expect(
        screen.getByPlaceholderText('Find a trace...')
      ).toBeInTheDocument();
    });

    it('fires onNameChange after 300ms debounce', () => {
      vi.useFakeTimers();
      const onNameChange = vi.fn();
      render(<SearchBar onNameChange={onNameChange} />);

      fireEvent.change(screen.getByPlaceholderText('Search by name...'), {
        target: { value: 'hello' }
      });

      expect(onNameChange).not.toHaveBeenCalledWith('hello');
      vi.advanceTimersByTime(300);
      expect(onNameChange).toHaveBeenCalledWith('hello');
    });

    it('fires onNameChange immediately with empty string when input is cleared', () => {
      vi.useFakeTimers();
      const onNameChange = vi.fn();
      render(<SearchBar onNameChange={onNameChange} />);

      const input = screen.getByPlaceholderText('Search by name...');
      fireEvent.change(input, { target: { value: 'hi' } });
      onNameChange.mockClear();

      fireEvent.change(input, { target: { value: '' } });
      expect(onNameChange).toHaveBeenCalledWith('');
      expect(onNameChange).toHaveBeenCalledTimes(1);
    });

    it('does not show clear button when input is empty', () => {
      render(<SearchBar />);
      expect(
        screen.queryByRole('button', { name: 'Clear search' })
      ).not.toBeInTheDocument();
    });

    it('shows clear button once input has text', async () => {
      const user = userEvent.setup();
      render(<SearchBar />);

      await user.type(screen.getByPlaceholderText('Search by name...'), 'a');
      expect(
        screen.getByRole('button', { name: 'Clear search' })
      ).toBeInTheDocument();
    });

    it('clears input and fires onNameChange when clear button is clicked', async () => {
      const onNameChange = vi.fn();
      const user = userEvent.setup();
      render(<SearchBar onNameChange={onNameChange} />);

      await user.type(
        screen.getByPlaceholderText('Search by name...'),
        'hello'
      );
      await user.click(screen.getByRole('button', { name: 'Clear search' }));

      expect(screen.getByPlaceholderText('Search by name...')).toHaveValue('');
      expect(onNameChange).toHaveBeenCalledWith('');
    });

    it('resets input when nameSearch prop resets to empty string', () => {
      const { rerender } = render(<SearchBar nameSearch="hello" />);
      rerender(<SearchBar nameSearch="" />);
      expect(screen.getByPlaceholderText('Search by name...')).toHaveValue('');
    });

    // A `name` set from outside (a group row click) must show in the box.
    it('populates input when nameSearch prop is set from outside', () => {
      const { rerender } = render(<SearchBar nameSearch="" />);
      rerender(<SearchBar nameSearch="Quote comparison" />);
      expect(screen.getByPlaceholderText('Search by name...')).toHaveValue(
        'Quote comparison'
      );
      expect(
        screen.getByRole('button', { name: 'Clear search' })
      ).toBeInTheDocument();
    });
  });

  describe('filter section', () => {
    it('does not render when metaKeys is empty', () => {
      render(<SearchBar />);
      expect(
        screen.queryByRole('button', { name: /add filter/i })
      ).not.toBeInTheDocument();
    });

    it('renders Add filter button when metaKeys are provided', () => {
      render(<SearchBar metaKeys={META_KEYS} />);
      expect(
        screen.getByRole('button', { name: /add filter/i })
      ).toBeInTheDocument();
    });

    describe('dropdown - key selection', () => {
      it('opens and shows all filter keys', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));

        expect(
          screen.getByRole('button', { name: /env/i })
        ).toBeInTheDocument();
        expect(
          screen.getByRole('button', { name: /customer/i })
        ).toBeInTheDocument();
        expect(
          screen.getByRole('button', { name: /region/i })
        ).toBeInTheDocument();
      });

      it('closes on outside mousedown', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        expect(
          screen.getByRole('button', { name: /env/i })
        ).toBeInTheDocument();

        fireEvent.mouseDown(document.body);

        expect(
          screen.queryByRole('button', { name: /env/i })
        ).not.toBeInTheDocument();
      });

      it('shows key search input only when more than 5 keys', async () => {
        const user = userEvent.setup();
        const { rerender } = render(<SearchBar metaKeys={META_KEYS} />);
        await user.click(screen.getByRole('button', { name: /add filter/i }));
        expect(
          screen.queryByPlaceholderText('Search...')
        ).not.toBeInTheDocument();

        fireEvent.mouseDown(document.body);
        rerender(<SearchBar metaKeys={MANY_META_KEYS} />);
        await user.click(screen.getByRole('button', { name: /add filter/i }));
        expect(screen.getByPlaceholderText('Search...')).toBeInTheDocument();
      });

      it('filters key list by key search text', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={MANY_META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.type(screen.getByPlaceholderText('Search...'), 'env');

        expect(
          screen.getByRole('button', { name: /env/i })
        ).toBeInTheDocument();
        expect(
          screen.queryByRole('button', { name: /customer/i })
        ).not.toBeInTheDocument();
      });

      it('picks a key with the arrow keys and Enter from the key search', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={MANY_META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.keyboard('{ArrowDown}{Enter}');

        expect(
          screen.getByPlaceholderText('Enter value...')
        ).toBeInTheDocument();
        expect(screen.getByText('customer')).toBeInTheDocument();
      });

      it('shows no matching message when key search yields nothing', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={MANY_META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.type(screen.getByPlaceholderText('Search...'), 'zzz');

        expect(screen.getByText(/no matching filters/i)).toBeInTheDocument();
      });
    });

    describe('dropdown - value input', () => {
      it('transitions to value input when a key is selected', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));

        expect(
          screen.getByPlaceholderText('Enter value...')
        ).toBeInTheDocument();
        expect(screen.getByText(/env/)).toBeInTheDocument();
      });

      it('calls onMetaFiltersChange and closes dropdown on Enter', async () => {
        const onMetaFiltersChange = vi.fn();
        const user = userEvent.setup();
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[]}
            onMetaFiltersChange={onMetaFiltersChange}
          />
        );

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));
        await user.type(screen.getByPlaceholderText('Enter value...'), 'prod');
        await user.keyboard('{Enter}');

        expect(onMetaFiltersChange).toHaveBeenCalledWith([
          { key: 'env', value: 'prod' }
        ]);
        expect(
          screen.queryByPlaceholderText('Enter value...')
        ).not.toBeInTheDocument();
      });

      it('trims whitespace from the committed value', async () => {
        const onMetaFiltersChange = vi.fn();
        const user = userEvent.setup();
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[]}
            onMetaFiltersChange={onMetaFiltersChange}
          />
        );

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));
        await user.type(
          screen.getByPlaceholderText('Enter value...'),
          '  prod  '
        );
        await user.keyboard('{Enter}');

        expect(onMetaFiltersChange).toHaveBeenCalledWith([
          { key: 'env', value: 'prod' }
        ]);
      });

      it('does not submit and stays open when Enter pressed with empty value', async () => {
        const onMetaFiltersChange = vi.fn();
        const user = userEvent.setup();
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[]}
            onMetaFiltersChange={onMetaFiltersChange}
          />
        );

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));
        await user.keyboard('{Enter}');

        expect(onMetaFiltersChange).not.toHaveBeenCalled();
        expect(
          screen.getByPlaceholderText('Enter value...')
        ).toBeInTheDocument();
      });

      it('does not add a duplicate filter', async () => {
        const onMetaFiltersChange = vi.fn();
        const user = userEvent.setup();
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[{ key: 'env', value: 'prod' }]}
            onMetaFiltersChange={onMetaFiltersChange}
          />
        );

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        // use exact name to avoid matching the chip's "Remove env filter" aria-label
        await user.click(screen.getByRole('button', { name: 'env' }));
        await user.type(screen.getByPlaceholderText('Enter value...'), 'prod');
        await user.keyboard('{Enter}');

        expect(onMetaFiltersChange).not.toHaveBeenCalled();
      });

      it('closes on Escape', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));
        await user.keyboard('{Escape}');

        expect(
          screen.queryByPlaceholderText('Enter value...')
        ).not.toBeInTheDocument();
      });

      it('returns to key list on Backspace with empty value', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));
        await user.keyboard('{Backspace}');

        expect(
          screen.queryByPlaceholderText('Enter value...')
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole('button', { name: /customer/i })
        ).toBeInTheDocument();
      });

      it('returns to key list when Back button is clicked', async () => {
        const user = userEvent.setup();
        render(<SearchBar metaKeys={META_KEYS} />);

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /env/i }));
        await user.click(screen.getByRole('button', { name: /← back/i }));

        expect(
          screen.queryByPlaceholderText('Enter value...')
        ).not.toBeInTheDocument();
        expect(
          screen.getByRole('button', { name: /customer/i })
        ).toBeInTheDocument();
      });
    });

    describe('filter chips', () => {
      it('renders active filter chips with key and value', () => {
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[
              { key: 'env', value: 'prod' },
              { key: 'customer', value: 'ACME' }
            ]}
          />
        );

        expect(screen.getByText('prod')).toBeInTheDocument();
        expect(screen.getByText('ACME')).toBeInTheDocument();
      });

      it('removes the correct filter when its X button is clicked', async () => {
        const onMetaFiltersChange = vi.fn();
        const user = userEvent.setup();
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[
              { key: 'env', value: 'prod' },
              { key: 'customer', value: 'ACME' }
            ]}
            onMetaFiltersChange={onMetaFiltersChange}
          />
        );

        await user.click(
          screen.getByRole('button', { name: 'Remove env: prod' })
        );

        expect(onMetaFiltersChange).toHaveBeenCalledWith([
          { key: 'customer', value: 'ACME' }
        ]);
      });

      it('appends new filter to existing ones', async () => {
        const onMetaFiltersChange = vi.fn();
        const user = userEvent.setup();
        render(
          <SearchBar
            metaKeys={META_KEYS}
            metaFilters={[{ key: 'env', value: 'prod' }]}
            onMetaFiltersChange={onMetaFiltersChange}
          />
        );

        await user.click(screen.getByRole('button', { name: /add filter/i }));
        await user.click(screen.getByRole('button', { name: /customer/i }));
        await user.type(screen.getByPlaceholderText('Enter value...'), 'ACME');
        await user.keyboard('{Enter}');

        expect(onMetaFiltersChange).toHaveBeenCalledWith([
          { key: 'env', value: 'prod' },
          { key: 'customer', value: 'ACME' }
        ]);
      });
    });
  });

  describe('without a name box', () => {
    it('shows a name given as a chip that clears it', () => {
      const onNameChange = vi.fn();
      render(
        <SearchBar
          showName={false}
          nameSearch="Meter"
          onNameChange={onNameChange}
        />
      );
      expect(screen.queryByPlaceholderText(/Search/)).toBeNull();
      fireEvent.click(
        screen.getByRole('button', { name: 'Remove name: Meter' })
      );
      expect(onNameChange).toHaveBeenCalledWith('');
    });
  });
});
