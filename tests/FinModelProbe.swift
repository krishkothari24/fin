import Foundation

/// Optional live check. Only the synthetic prompts supplied by ios-device.mjs are used.
@main
struct FinModelProbe {
    struct Prompt: Decodable {
        var question: String
        var scope: String
    }

    static func main() async throws {
        let input = FileHandle.standardInput.readDataToEndOfFile()
        let prompts = try JSONDecoder().decode([Prompt].self, from: input)
        guard FinQuestionModel.status == .available else {
            print("null")
            return
        }
        var results: [FinQuestionModel.Match?] = []
        for prompt in prompts {
            let result = try? await FinQuestionModel.classify(prompt.question, portfolio: prompt.scope == "portfolio")
            results.append(result)
        }
        FileHandle.standardOutput.write(try JSONEncoder().encode(results))
    }
}
