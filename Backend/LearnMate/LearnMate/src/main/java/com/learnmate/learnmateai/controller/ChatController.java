package com.learnmate.learnmateai.controller;

import com.learnmate.learnmateai.dto.ChatRequest;
import com.learnmate.learnmateai.dto.ChatResponse;
import com.learnmate.learnmateai.model.ChatMessage;
import com.learnmate.learnmateai.model.LearningHistory;
import com.learnmate.learnmateai.orchestrator.AgentOrchestrator;
import com.learnmate.learnmateai.repository.LearningHistoryRepository;
import com.learnmate.learnmateai.service.AiUsageService;
import com.learnmate.learnmateai.service.ChatHistoryService;
import jakarta.validation.Valid;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
public class ChatController {

    private final AgentOrchestrator orchestrator;
    private final ChatHistoryService chatHistoryService;
    private final LearningHistoryRepository historyRepository;
    private final AiUsageService aiUsage;

    public ChatController(AgentOrchestrator orchestrator,
                          ChatHistoryService chatHistoryService,
                          LearningHistoryRepository historyRepository,
                          AiUsageService aiUsage) {
        this.orchestrator = orchestrator;
        this.chatHistoryService = chatHistoryService;
        this.historyRepository = historyRepository;
        this.aiUsage = aiUsage;
    }

    @PostMapping("/api/chat")
    public ChatResponse chat(@Valid @RequestBody ChatRequest request, Authentication auth) {
        String sessionId = (request.sessionId() == null || request.sessionId().isBlank())
                ? UUID.randomUUID().toString()
                : request.sessionId();

        aiUsage.beforeQuestion(auth.getName()); // daily question limit (429 when used up)
        ChatResponse response = orchestrator.handle(request, auth.getName(), sessionId);

        // --- persisted per-session chat history (drives the sidebar + chat UI) ---
        chatHistoryService.saveLearnerMessage(
                auth.getName(), sessionId, request.query(), request.subject(), request.level()
        );

        chatHistoryService.saveTutorMessage(
                auth.getName(), sessionId, response.answer(), request.subject(), request.level(), response.citations()
        );

        // --- flat analytics log, kept solely for admin reporting (query+answer per row) ---
        LearningHistory history = new LearningHistory();
        history.setUsername(auth.getName());
        history.setQuery(request.query());
        history.setAnswer(response.answer());
        history.setSubject(request.subject());
        history.setLevel(request.level());
        historyRepository.save(history);

        return response.withSessionId(sessionId);
    }

    // Uploaded documents for the student's own school + class; the chat's
    // "quiz me" picker lists these so the student chooses what to be quizzed on.
    // Today's question limit for the chat screen: { limit (0 = none), used, remaining }.
    @GetMapping("/api/chat/limit")
    public Map<String, Object> limit(Authentication auth) {
        return aiUsage.status(auth.getName());
    }

    @GetMapping("/api/chat/materials")
    public List<Map<String, Object>> materials(@RequestParam(value = "standard", required = false) String standard,
                                               Authentication auth) {
        return orchestrator.quizMaterials(auth.getName(), standard);
    }

    @GetMapping("/api/chat/sessions")
    public List<Map<String, Object>> sessions(Authentication auth) {
        return chatHistoryService.getSessions(auth.getName());
    }

    @GetMapping("/api/chat/history")
    public List<ChatMessage> history(@RequestParam String sessionId, Authentication auth) {
        return chatHistoryService.getSessionHistory(auth.getName(), sessionId);
    }

    @DeleteMapping("/api/chat/history")
    public void deleteSession(@RequestParam String sessionId, Authentication auth) {
        chatHistoryService.clearSession(auth.getName(), sessionId);
    }
}