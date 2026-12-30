import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { of, Subject } from 'rxjs';

const providers = new Map<unknown, unknown>();

jest.mock('@angular/core', () => ({
  Directive: () => () => {},
  Output: () => () => {},
  ViewChild: () => () => {},
  EventEmitter: class<T> extends Subject<T> {
    emit(value?: T) {
      this.next(value as T);
    }
  },
  inject: (token: unknown, options?: { optional?: boolean }) => {
    if (providers.has(token)) {
      return providers.get(token);
    }
    if (options?.optional) {
      return null;
    }
    throw new Error(`No provider for ${String(token)}`);
  }
}));

jest.mock('@angular/common', () => ({
  Location: class Location {}
}));

jest.mock('@angular/router', () => ({
  ActivatedRoute: class ActivatedRoute {},
  Router: class Router {}
}));

jest.mock('@angular/cdk/collections', () => ({
  SelectionModel: class SelectionModel<T> {
    selected: T[] = [];
    hasValue() {
      return this.selected.length > 0;
    }
    isSelected(value: T) {
      return this.selected.includes(value);
    }
    select(...values: T[]) {
      values.forEach(v => {
        if (!this.selected.includes(v)) {
          this.selected.push(v);
        }
      });
    }
    deselect(...values: T[]) {
      this.selected = this.selected.filter(v => !values.includes(v));
    }
    toggle(value: T) {
      if (this.isSelected(value)) {
        this.deselect(value);
      } else {
        this.select(value);
      }
    }
  }
}));

jest.mock('@angular/material/paginator', () => ({
  MatPaginator: class MatPaginator {}
}));

jest.mock('@angular/material/sort', () => ({}));

import { BaseTableConfig, encodeConfig } from './config';
import { NgxMaterialDataTable } from './table';

class TestTable extends NgxMaterialDataTable<{ id: number }, BaseTableConfig> {
  override paginator = { page: new Subject() } as any;

  constructor() {
    super('persons', () => of({ results: [], totalResultsSize: 0 }));
  }

  getCurrentConfig() {
    return this.config.value;
  }

  updateConfig(config: BaseTableConfig) {
    this.config.next(config);
  }
}

describe('NgxMaterialDataTable', () => {
  beforeEach(() => {
    providers.clear();
  });

  it('reads config from ActivatedRoute snapshot queryParams when available', () => {
    const encoded = encodeConfig({ pageIndex: 2, pageSize: 25 });
    providers.set(ActivatedRoute, {
      snapshot: { queryParams: { persons: encoded } }
    });
    providers.set(Router, {
      navigated: true,
      events: new Subject(),
      navigate: jest.fn(() => Promise.resolve(true)),
      parseUrl: jest.fn()
    });
    providers.set(Location, {
      path: () => '/'
    });

    const table = new TestTable();

    expect(table.initialPageEvent.pageIndex).toBe(2);
    expect(table.initialPageEvent.pageSize).toBe(25);
    expect(table.getCurrentConfig()).toMatchObject({ pageIndex: 2, pageSize: 25 });
  });

  it('falls back to Location path when ActivatedRoute snapshot queryParams are empty before initial navigation', () => {
    const encoded = encodeConfig({ pageIndex: 3, pageSize: 10 });
    const parseUrl = jest.fn(() => ({ queryParams: { persons: encoded } }));
    providers.set(ActivatedRoute, {
      snapshot: { queryParams: {} }
    });
    providers.set(Router, {
      navigated: false,
      events: new Subject(),
      navigate: jest.fn(() => Promise.resolve(true)),
      parseUrl
    });
    providers.set(Location, {
      path: () => `/?persons=${encodeURIComponent(encoded)}&other=1`
    });

    const table = new TestTable();

    expect(parseUrl).toHaveBeenCalledWith(`/?persons=${encodeURIComponent(encoded)}&other=1`);
    expect(table.initialPageEvent.pageIndex).toBe(3);
    expect(table.initialPageEvent.pageSize).toBe(10);
    expect(table.getCurrentConfig()).toMatchObject({ pageIndex: 3, pageSize: 10 });
  });

  it('handles missing Location or malformed URLs gracefully', () => {
    providers.set(ActivatedRoute, {
      snapshot: { queryParams: {} }
    });
    providers.set(Router, {
      navigated: false,
      events: new Subject(),
      navigate: jest.fn(() => Promise.resolve(true)),
      parseUrl: () => {
        throw new URIError('URI malformed');
      }
    });
    providers.set(Location, {
      path: () => '/?persons=%E0%A4%A'
    });

    const table = new TestTable();

    expect(table.initialPageEvent.pageIndex).toBe(0);
    expect(table.initialPageEvent.pageSize).toBe(5);
  });

  it('defers router.navigate in storeConfigInUrl until initial navigation finishes', () => {
    const encoded = encodeConfig({ pageIndex: 2, pageSize: 10 });
    const events$ = new Subject<unknown>();
    const router = {
      navigated: false,
      events: events$,
      navigate: jest.fn(() => Promise.resolve(true)),
      parseUrl: () => ({ queryParams: { persons: encoded } })
    };
    providers.set(ActivatedRoute, {
      snapshot: { queryParams: {} }
    });
    providers.set(Router, router);
    providers.set(Location, {
      path: () => `/?persons=${encodeURIComponent(encoded)}`
    });

    const table = new TestTable();
    const emittedConfigs: BaseTableConfig[] = [];
    table.configChange.subscribe(c => emittedConfigs.push(c));

    table.ngOnInit();
    table.ngAfterViewInit();

    expect(emittedConfigs).toHaveLength(1);
    expect(emittedConfigs[0]).toMatchObject({ pageIndex: 2, pageSize: 10 });
    expect(router.navigate).not.toHaveBeenCalled();

    // Update config before initial navigation completes
    table.updateConfig({ pageIndex: 4, pageSize: 10 });
    expect(emittedConfigs).toHaveLength(2);
    expect(router.navigate).not.toHaveBeenCalled();

    // Initial navigation finishes
    router.navigated = true;
    events$.next({});

    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith([], {
      queryParams: {
        persons: encodeConfig({ pageIndex: 4, pageSize: 10 })
      },
      queryParamsHandling: 'merge',
      skipLocationChange: false,
      replaceUrl: true
    });

    // Subsequent updates navigate immediately
    table.updateConfig({ pageIndex: 5, pageSize: 10 });
    expect(router.navigate).toHaveBeenCalledTimes(2);
    expect(router.navigate).toHaveBeenLastCalledWith([], {
      queryParams: {
        persons: encodeConfig({ pageIndex: 5, pageSize: 10 })
      },
      queryParamsHandling: 'merge',
      skipLocationChange: false,
      replaceUrl: true
    });

    table.ngOnDestroy();
  });

  it('navigates immediately in storeConfigInUrl when router has already navigated', () => {
    const encoded = encodeConfig({ pageIndex: 1, pageSize: 5 });
    const router = {
      navigated: true,
      events: new Subject(),
      navigate: jest.fn(() => Promise.resolve(true)),
      parseUrl: jest.fn()
    };
    providers.set(ActivatedRoute, {
      snapshot: { queryParams: { persons: encoded } }
    });
    providers.set(Router, router);

    const table = new TestTable();
    table.ngOnInit();
    table.ngAfterViewInit();

    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith([], {
      queryParams: {
        persons: encodeConfig({ pageIndex: 1, pageSize: 5 })
      },
      queryParamsHandling: 'merge',
      skipLocationChange: false,
      replaceUrl: true
    });

    table.ngOnDestroy();
  });
});
