//! Templates iniciais do Workflow Builder. São definições comuns (editáveis/duplicáveis); todas passam por `flows::validate`.
//! O comando de validação padrão (`git diff --check`) existe em qualquer repositório; troque pelo comando de testes do projeto.

use crate::flows::{FlowDef, FlowEdge, FlowNode};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub key: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub definition: FlowDef,
}

const CHECK: &str = "git diff --check";

fn node(
    id: &str,
    kind: &str,
    title: &str,
    prompt: &str,
    sandbox: Option<&str>,
    command: Option<&str>,
) -> FlowNode {
    FlowNode {
        id: id.into(),
        kind: kind.into(),
        title: title.into(),
        agent: None,
        prompt: prompt.into(),
        sandbox: sandbox.map(String::from),
        command: command.map(String::from),
        x: 0.0,
        y: 0.0,
    }
}
fn edge(from: &str, to: &str) -> FlowEdge {
    FlowEdge {
        from: from.into(),
        to: to.into(),
        branch: None,
    }
}
fn branch(from: &str, to: &str, b: &str) -> FlowEdge {
    FlowEdge {
        from: from.into(),
        to: to.into(),
        branch: Some(b.into()),
    }
}

/// Posiciona em colunas pela profundidade (maior caminho) para um desenho legível sem edição manual.
fn layout(mut def: FlowDef) -> FlowDef {
    let mut depth = vec![0usize; def.nodes.len()];
    for _ in 0..def.nodes.len() {
        for e in &def.edges {
            let (Some(a), Some(b)) = (
                def.nodes.iter().position(|n| n.id == e.from),
                def.nodes.iter().position(|n| n.id == e.to),
            ) else {
                continue;
            };
            depth[b] = depth[b].max(depth[a] + 1);
        }
    }
    let mut row = vec![0usize; def.nodes.len() + 1];
    for (i, n) in def.nodes.iter_mut().enumerate() {
        n.x = depth[i] as f64 * 260.0;
        n.y = row[depth[i]] as f64 * 130.0;
        row[depth[i]] += 1;
    }
    def
}

const WRITE: Option<&str> = Some("workspace-write");

pub fn templates() -> Vec<Template> {
    vec![
        Template {
            key: "feature",
            name: "Implementação de funcionalidade",
            description: "Planejamento → implementação → testes → revisão → aprovação → integração.",
            definition: layout(FlowDef {
                nodes: vec![
                    node("plan", "planner", "Planejamento", "Analise o projeto e descreva o plano da funcionalidade pedida: arquivos afetados, contratos e riscos. Não altere arquivos.", None, None),
                    node("impl", "agent", "Implementação", "Implemente o plano recebido, com testes quando fizer sentido. Faça commits pequenos.", WRITE, None),
                    node("tests", "validation", "Testes", "Verifique o resultado da implementação.", None, Some(CHECK)),
                    node("review", "agent", "Revisão", "Revise as alterações da implementação: correção, segurança e legibilidade. Liste problemas objetivos. Não altere arquivos.", None, None),
                    node("approve", "approval", "Aprovar integração", "", None, None),
                    node("merge", "integration", "Integração", "", None, None),
                    node("result", "result", "Resultado", "", None, None),
                ],
                edges: vec![edge("plan", "impl"), edge("impl", "tests"), edge("tests", "review"), edge("review", "approve"), edge("approve", "merge"), edge("merge", "result")],
            }),
        },
        Template {
            key: "bugfix",
            name: "Correção de bug",
            description: "Diagnóstico → correção → testes; se falhar, reanálise; se passar, aprovação e integração.",
            definition: layout(FlowDef {
                nodes: vec![
                    node("diag", "planner", "Diagnóstico", "Reproduza mentalmente o bug descrito, encontre a causa raiz e proponha a correção mínima. Não altere arquivos.", None, None),
                    node("fix", "agent", "Correção", "Aplique a correção mínima da causa raiz e adicione um teste que falharia sem ela.", WRITE, None),
                    node("tests", "validation", "Testes", "Valide a correção.", None, Some(CHECK)),
                    node("ok", "condition", "Testes passaram?", "", None, None),
                    node("approve", "approval", "Aprovar integração", "", None, None),
                    node("merge", "integration", "Integração", "", None, None),
                    node("done", "result", "Resultado", "", None, None),
                    node("again", "agent", "Reanálise", "Os testes falharam. Analise o que deu errado na correção e explique o que ajustar. Não altere arquivos.", None, None),
                    node("failed", "result", "Resultado (falhou)", "", None, None),
                ],
                edges: vec![edge("diag", "fix"), edge("fix", "tests"), edge("tests", "ok"), branch("ok", "approve", "true"), edge("approve", "merge"), edge("merge", "done"), branch("ok", "again", "false"), edge("again", "failed")],
            }),
        },
        Template {
            key: "code-review",
            name: "Code Review",
            description: "Análise → revisão independente → relatório. Somente leitura.",
            definition: layout(FlowDef {
                nodes: vec![
                    node("analysis", "agent", "Análise", "Analise as mudanças recentes do projeto (git diff/log) e resuma o que mudou e por quê. Não altere arquivos.", None, None),
                    node("review", "agent", "Revisão", "Revise as mudanças analisadas: bugs, segurança, desempenho e testes ausentes. Cite arquivo e linha. Não altere arquivos.", None, None),
                    node("report", "result", "Relatório", "", None, None),
                ],
                edges: vec![edge("analysis", "review"), edge("review", "report")],
            }),
        },
        Template {
            key: "fullstack",
            name: "Desenvolvimento Full Stack",
            description: "Arquitetura → frontend e backend em paralelo → aprovação → integração → testes.",
            definition: layout(FlowDef {
                nodes: vec![
                    node("arch", "planner", "Arquitetura", "Defina os contratos entre frontend e backend (rotas, tipos, erros) e a divisão do trabalho. Não altere arquivos.", None, None),
                    node("front", "agent", "Frontend", "Implemente a parte de interface seguindo exatamente os contratos definidos.", WRITE, None),
                    node("back", "agent", "Backend", "Implemente a parte de servidor seguindo exatamente os contratos definidos.", WRITE, None),
                    node("approve", "approval", "Aprovar integração", "", None, None),
                    node("merge", "integration", "Integração", "", None, None),
                    node("tests", "validation", "Testes", "Valide o resultado integrado.", None, Some(CHECK)),
                    node("result", "result", "Resultado", "", None, None),
                ],
                edges: vec![edge("arch", "front"), edge("arch", "back"), edge("front", "approve"), edge("back", "approve"), edge("approve", "merge"), edge("merge", "tests"), edge("tests", "result")],
            }),
        },
        Template {
            key: "refactor",
            name: "Refatoração",
            description: "Análise → planejamento → refatoração → testes → aprovação → integração.",
            definition: layout(FlowDef {
                nodes: vec![
                    node("analysis", "planner", "Análise", "Mapeie o código a refatorar: dependências, pontos de acoplamento e cobertura de testes. Não altere arquivos.", None, None),
                    node("plan", "planner", "Planejamento", "Proponha passos pequenos e reversíveis para a refatoração, sem mudar comportamento. Não altere arquivos.", None, None),
                    node("refactor", "agent", "Refatoração", "Execute os passos propostos sem alterar o comportamento observável.", WRITE, None),
                    node("tests", "validation", "Testes", "Garanta que nada quebrou.", None, Some(CHECK)),
                    node("approve", "approval", "Aprovar integração", "", None, None),
                    node("merge", "integration", "Integração", "", None, None),
                    node("result", "result", "Resultado", "", None, None),
                ],
                edges: vec![edge("analysis", "plan"), edge("plan", "refactor"), edge("refactor", "tests"), edge("tests", "approve"), edge("approve", "merge"), edge("merge", "result")],
            }),
        },
        Template {
            key: "tests",
            name: "Testes e validação",
            description: "Análise de cobertura → escrita de testes → execução; se falhar, correção e nova execução.",
            definition: layout(FlowDef {
                nodes: vec![
                    node("coverage", "agent", "Análise de cobertura", "Identifique o que está sem testes e priorize por risco. Não altere arquivos.", None, None),
                    node("write", "agent", "Escrever testes", "Escreva os testes priorizados, seguindo as convenções do projeto.", WRITE, None),
                    node("run", "validation", "Executar testes", "Execute a verificação.", None, Some(CHECK)),
                    node("ok", "condition", "Passaram?", "", None, None),
                    node("good", "result", "Resultado", "", None, None),
                    node("fix", "agent", "Corrigir falhas", "Alguns testes ou verificações falharam. Corrija a causa (teste ou código) com mudanças mínimas.", WRITE, None),
                    node("rerun", "validation", "Executar novamente", "Execute a verificação de novo.", None, Some(CHECK)),
                    node("final", "result", "Resultado (após correção)", "", None, None),
                ],
                edges: vec![edge("coverage", "write"), edge("write", "run"), edge("run", "ok"), branch("ok", "good", "true"), branch("ok", "fix", "false"), edge("fix", "rerun"), edge("rerun", "final")],
            }),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn todos_os_templates_sao_validos_e_unicos() {
        let all = templates();
        assert_eq!(all.len(), 6);
        let keys: std::collections::HashSet<_> = all.iter().map(|t| t.key).collect();
        assert_eq!(keys.len(), 6);
        for t in &all {
            crate::flows::validate(&t.definition).unwrap_or_else(|e| panic!("{}: {e}", t.key));
            assert!(
                t.definition.nodes.iter().any(|n| n.x > 0.0),
                "{} tem layout",
                t.key
            );
        }
    }
}
