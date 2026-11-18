import { Routes } from '@angular/router';
import { authGuard } from './core/auth/auth.guard';
import { ShellComponent } from './layout/shell';

export const routes: Routes = [
  {
    path: 'entrar',
    title: 'Entrar · Olerite',
    loadComponent: () => import('./features/auth/login').then((m) => m.LoginComponent),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'painel' },
      {
        path: 'painel',
        title: 'Painel · Olerite',
        loadComponent: () => import('./features/dashboard/dashboard').then((m) => m.DashboardComponent),
      },
      {
        path: 'projetos',
        title: 'Projetos · Olerite',
        loadComponent: () => import('./features/projects/projects-screen').then((m) => m.ProjectsScreenComponent),
      },
      {
        path: 'funcionarios',
        title: 'Funcionários · Olerite',
        loadComponent: () => import('./features/employees/employees-screen').then((m) => m.EmployeesScreenComponent),
      },
      {
        path: 'ponto',
        title: 'Ponto e horas · Olerite',
        loadComponent: () => import('./features/time/time-screen').then((m) => m.TimeScreenComponent),
      },
      {
        path: 'regras',
        title: 'Regras e parâmetros · Olerite',
        loadComponent: () => import('./features/rules/rules-screen').then((m) => m.RulesScreenComponent),
      },
      {
        path: 'folha',
        title: 'Cálculo da folha · Olerite',
        loadComponent: () => import('./features/payroll/runs-screen').then((m) => m.RunsScreenComponent),
      },
      {
        path: 'folha/:runId',
        title: 'Folha do projeto · Olerite',
        loadComponent: () => import('./features/payroll/run-detail').then((m) => m.RunDetailComponent),
      },
      {
        path: 'holerite/:lineId',
        title: 'Holerite · Olerite',
        loadComponent: () => import('./features/payroll/payslip').then((m) => m.PayslipComponent),
      },
      {
        path: 'planilhas',
        title: 'Planilhas · Olerite',
        loadComponent: () => import('./features/spreadsheets/spreadsheets-screen').then((m) => m.SpreadsheetsScreenComponent),
      },
      {
        path: 'conexao',
        title: 'Conexão · Olerite',
        loadComponent: () => import('./features/settings/connection-screen').then((m) => m.ConnectionScreenComponent),
      },
    ],
  },
  { path: '**', redirectTo: 'painel' },
];
